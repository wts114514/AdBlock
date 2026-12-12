// Prevents a console window from appearing on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::sync::Mutex;

#[cfg(desktop)]
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
#[cfg(desktop)]
use tauri::tray::{MouseButton, MouseButtonState, TrayIconEvent};
use tauri::Manager;
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

/// Holds the running backend sidecar child process so it can be killed on exit.
struct Sidecar(Mutex<Option<CommandChild>>);

/// Returns the operating system locale so the frontend can pick a language
/// before the first paint instead of relying on the webview's locale.
#[tauri::command]
fn system_locale() -> String {
    sys_locale::get_locale().unwrap_or_else(|| "en-US".to_string())
}

#[cfg(desktop)]
fn show_main_window<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_adblock_vpn::init())
        .invoke_handler(tauri::generate_handler![system_locale])
        .manage(Sidecar(Mutex::new(None)))
        .setup(|app| {
            // ---- Build the tray menu and attach it to the config-defined tray ----
            #[cfg(desktop)]
            {
                let show_item = MenuItem::with_id(app, "show", "Open AdBlock", true, None::<&str>)?;
                let quit_item = MenuItem::with_id(app, "quit", "Quit AdBlock", true, None::<&str>)?;
                let separator = PredefinedMenuItem::separator(app)?;
                let menu = Menu::with_items(app, &[&show_item, &separator, &quit_item])?;

                if let Some(tray) = app.tray_by_id("main") {
                    tray.set_menu(Some(menu))?;
                    tray.set_tooltip(Some("AdBlock"))?;
                }

                app.on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => show_main_window(app),
                    "quit" => app.exit(0),
                    _ => {}
                });

                app.on_tray_icon_event(|app, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main_window(app);
                    }
                });
            }

            // ---- Spawn the Go backend sidecar ----
            // Desktop only: the shell plugin cannot spawn processes on Android,
            // so the Kotlin VPN plugin starts the bundled Go binary instead.
            #[cfg(desktop)]
            {
                let data_dir = app.path().app_config_dir().ok();
                let mut cmd = match app.shell().sidecar("adblock-backend") {
                    Ok(cmd) => cmd,
                    Err(error) => {
                        eprintln!("[backend] sidecar lookup failed: {error}");
                        return Ok(());
                    }
                };
                if let Some(dir) = data_dir {
                    cmd = cmd.args(["-datadir", dir.to_string_lossy().as_ref()]);
                }

                match cmd.spawn() {
                    Ok((mut rx, child)) => {
                        *app.state::<Sidecar>().0.lock().unwrap() = Some(child);
                        tauri::async_runtime::spawn(async move {
                            while let Some(event) = rx.recv().await {
                                match event {
                                    CommandEvent::Stdout(bytes) => {
                                        println!("[backend] {}", String::from_utf8_lossy(&bytes));
                                    }
                                    CommandEvent::Stderr(bytes) => {
                                        eprintln!("[backend] {}", String::from_utf8_lossy(&bytes));
                                    }
                                    CommandEvent::Terminated(payload) => {
                                        eprintln!("[backend] terminated: {payload:?}");
                                        break;
                                    }
                                    _ => {}
                                }
                            }
                        });
                    }
                    Err(error) => {
                        eprintln!("[backend] failed to spawn sidecar: {error}");
                    }
                }
            }

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                if let Some(state) = app.try_state::<Sidecar>() {
                    if let Some(child) = state.0.lock().unwrap().take() {
                        let _ = child.kill();
                    }
                }
            }
        });
}
