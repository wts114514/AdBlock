//! Thin newline-delimited JSON adapter around Brave's adblock-rust engine.
//!
//! The Go proxy spawns this process and streams requests over stdin/stdout.
//! Keeping the engine out of process lets the Go side stay CGO-free while the
//! product still uses the real adblock-rust matcher instead of a hand-rolled
//! rule engine.

use std::fs;
use std::io::{self, BufRead, Write};
use std::panic::{self, AssertUnwindSafe};

use adblock::lists::{FilterSet, ParseOptions};
use adblock::request::Request;
use adblock::Engine;
use serde_json::{json, Value};

fn count_rules(text: &str) -> usize {
    text.lines()
        .filter(|line| {
            let trimmed = line.trim();
            !trimmed.is_empty() && !trimmed.starts_with('!') && !trimmed.starts_with('[')
        })
        .count()
}

fn load_engine(path: &str) -> Result<(Engine, usize), String> {
    let text = fs::read_to_string(path).map_err(|e| format!("read {path}: {e}"))?;
    let rules = count_rules(&text);
    // `true` enables source/debug info so we can report the matched rule text.
    let mut set = FilterSet::new(true);
    set.add_filter_list(text, ParseOptions::default());
    Ok((Engine::new_with_filter_set(set), rules))
}

fn respond(value: Value) {
    let encoded = serde_json::to_string(&value).unwrap_or_else(|_| "{\"ok\":false}".to_string());
    println!("{encoded}");
    let _ = io::stdout().flush();
}

fn handle_match(engine: &Engine, request: &Value) -> Value {
    let url = request.get("url").and_then(Value::as_str).unwrap_or("");
    if url.is_empty() {
        return json!({ "ok": false, "error": "missing url" });
    }
    let source = request
        .get("source_url")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .unwrap_or(url);
    let resource_type = request
        .get("type")
        .and_then(Value::as_str)
        .unwrap_or("other");

    let parsed = match Request::new(url, source, resource_type, "get") {
        Ok(req) => req,
        Err(err) => return json!({ "ok": false, "error": err.to_string() }),
    };

    let outcome = panic::catch_unwind(AssertUnwindSafe(|| engine.check_network_request(&parsed)));
    match outcome {
        Ok(result) => {
            let blocked = result.should_block();
            let rule = result
                .filter
                .as_ref()
                .and_then(|f| f.raw_line.clone())
                .unwrap_or_default();
            json!({
                "ok": true,
                "blocked": blocked,
                "rule": rule,
                "important": result.important,
                "exception": result.exception.is_some(),
                "redirect": result.redirect,
            })
        }
        Err(_) => json!({ "ok": false, "error": "engine panicked while matching" }),
    }
}

fn handle_cosmetic(engine: &Engine, request: &Value) -> Value {
    let url = request.get("url").and_then(Value::as_str).unwrap_or("");
    if url.is_empty() {
        return json!({ "ok": false, "error": "missing url" });
    }
    let resources = engine.url_cosmetic_resources(url);
    let selectors: Vec<String> = resources.hide_selectors.into_iter().collect();
    json!({
        "ok": true,
        "selectors": selectors,
        "generichide": resources.generichide,
    })
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let mut lists_path = String::new();
    let mut index = 1;
    while index < args.len() {
        if args[index] == "-lists" && index + 1 < args.len() {
            lists_path = args[index + 1].clone();
            index += 2;
        } else {
            index += 1;
        }
    }
    if lists_path.is_empty() {
        eprintln!("adblock-engine: -lists <path> is required");
        std::process::exit(2);
    }

    let (mut engine, mut rules) = match load_engine(&lists_path) {
        Ok(loaded) => loaded,
        Err(err) => {
            eprintln!("adblock-engine: {err}");
            std::process::exit(3);
        }
    };

    let stdin = io::stdin();
    for line in stdin.lock().lines() {
        let line = match line {
            Ok(line) => line,
            Err(_) => break,
        };
        if line.trim().is_empty() {
            continue;
        }
        let request: Value = match serde_json::from_str(&line) {
            Ok(value) => value,
            Err(err) => {
                respond(json!({ "ok": false, "error": format!("invalid json: {err}") }));
                continue;
            }
        };

        match request.get("cmd").and_then(Value::as_str).unwrap_or("") {
            "status" => respond(json!({
                "ok": true,
                "rules": rules,
                "version": env!("CARGO_PKG_VERSION"),
                "lists": lists_path,
            })),
            "reload" => match load_engine(&lists_path) {
                Ok((new_engine, new_rules)) => {
                    engine = new_engine;
                    rules = new_rules;
                    respond(json!({ "ok": true, "rules": rules }));
                }
                Err(err) => respond(json!({ "ok": false, "error": err })),
            },
            "match" => respond(handle_match(&engine, &request)),
            "cosmetic" => respond(handle_cosmetic(&engine, &request)),
            other => respond(json!({ "ok": false, "error": format!("unknown command: {other}") })),
        }
    }
}
