package main

import (
	"strings"
	"sync/atomic"
	"time"
)

// pickerInjectMarker is used to detect an already-instrumented document.
const pickerInjectMarker = "adblock-element-picker"

// pickerScript is injected before </body> on MITM'd HTML pages while the
// desktop element picker is armed.
const pickerScript = `<script id="` + pickerInjectMarker + `">
(function () {
  if (window.__adblockPickerLoaded) return;
  window.__adblockPickerLoaded = true;

  var domain = location.hostname || "";
  var overlay = document.createElement("div");
  overlay.setAttribute("style", "position:fixed;pointer-events:none;z-index:2147483646;border:2px solid #22c55e;background:rgba(34,197,94,0.12);border-radius:3px;display:none");
  var badge = document.createElement("div");
  badge.setAttribute("style", "position:fixed;pointer-events:none;z-index:2147483647;background:#0b0f0e;color:#22c55e;font:11px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;padding:2px 6px;border-radius:3px;display:none;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,.5)");
  var panel = null;
  var hovered = null;

  function mount() {
    document.documentElement.appendChild(overlay);
    document.documentElement.appendChild(badge);
  }
  function unmount() {
    if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
    if (badge.parentNode) badge.parentNode.removeChild(badge);
    if (panel && panel.parentNode) panel.parentNode.removeChild(panel);
    panel = null;
    document.removeEventListener("mousemove", onMove, true);
    document.removeEventListener("click", onClick, true);
  }

  function isStableClass(c) {
    if (!c || c.length > 40) return false;
    if (/^[0-9]/.test(c)) return false;
    if (/[0-9a-f]{8,}/i.test(c)) return false;
    if (/[0-9]{3,}/.test(c)) return false;
    if (/^(css|sc|jsx|emotion|svelte)-[a-z0-9]{4,}$/i.test(c)) return false;
    return true;
  }

  function uniqueSelector(sel) {
    try { return document.querySelectorAll(sel).length === 1; } catch (e) { return false; }
  }

  function cssPath(el) {
    var parts = [];
    while (el && el.nodeType === 1 && parts.length < 6) {
      var p = el.nodeName.toLowerCase();
      if (el.id) {
        parts.unshift(p + "#" + CSS.escape(el.id));
        break;
      }
      var parent = el.parentElement;
      if (!parent) { parts.unshift(p); break; }
      var same = Array.prototype.filter.call(parent.children, function (c) { return c.nodeName === el.nodeName; });
      if (same.length > 1) p += ":nth-of-type(" + (same.indexOf(el) + 1) + ")";
      parts.unshift(p);
      el = parent;
    }
    return parts.join(" > ");
  }

  function buildSelector(el) {
    if (el.id) {
      var idSel = "#" + CSS.escape(el.id);
      if (uniqueSelector(idSel)) return idSel;
    }
    var tagName = el.nodeName.toLowerCase();
    var classes = Array.prototype.filter.call(el.classList || [], isStableClass).slice(0, 3);
    if (classes.length) {
      var combos = [tagName + "." + classes.map(function (c) { return CSS.escape(c); }).join(".")];
      classes.forEach(function (c) { combos.push("." + CSS.escape(c)); });
      for (var i = 0; i < combos.length; i++) {
        if (uniqueSelector(combos[i])) return combos[i];
      }
    }
    var attrs = ["data-ad", "data-ad-slot", "data-testid", "data-qa", "aria-label", "name", "role"];
    for (var j = 0; j < attrs.length; j++) {
      var v = el.getAttribute(attrs[j]);
      if (v && v.length <= 40) {
        var aSel = tagName + "[" + attrs[j] + '="' + v.replace(/"/g, '\\"') + '"]';
        if (uniqueSelector(aSel)) return aSel;
      }
    }
    return cssPath(el);
  }

  function describe(el) {
    var r = el.getBoundingClientRect();
    return el.nodeName.toLowerCase() + " · " + Math.round(r.width) + "×" + Math.round(r.height);
  }

  function onMove(e) {
    var el = document.elementFromPoint(e.clientX, e.clientY);
    if (!el || el === overlay || el === badge || (panel && panel.contains(el))) return;
    if (el === document.documentElement || el === document.body) {
      overlay.style.display = "none";
      badge.style.display = "none";
      hovered = null;
      return;
    }
    hovered = el;
    var r = el.getBoundingClientRect();
    overlay.style.display = "block";
    overlay.style.left = r.left + "px";
    overlay.style.top = r.top + "px";
    overlay.style.width = r.width + "px";
    overlay.style.height = r.height + "px";
    badge.style.display = "block";
    badge.textContent = describe(el);
    badge.style.left = Math.max(0, r.left) + "px";
    badge.style.top = Math.max(0, r.top - 22) + "px";
  }

  function button(label, primary) {
    var b = document.createElement("button");
    b.textContent = label;
    b.setAttribute("style", "border:0;border-radius:6px;padding:6px 12px;font:12px/1.2 ui-sans-serif,system-ui,sans-serif;cursor:pointer;" +
      (primary ? "background:#22c55e;color:#04140a;font-weight:600" : "background:rgba(255,255,255,.08);color:#e4e4e7"));
    return b;
  }

  function showPanel(selector, el) {
    if (panel && panel.parentNode) panel.parentNode.removeChild(panel);
    panel = document.createElement("div");
    panel.setAttribute("style", "position:fixed;z-index:2147483647;right:16px;bottom:16px;width:340px;background:#0b0f0e;color:#e4e4e7;border:1px solid rgba(255,255,255,.12);border-radius:10px;padding:12px;box-shadow:0 12px 32px rgba(0,0,0,.6);font:12px/1.5 ui-sans-serif,system-ui,sans-serif");

    var title = document.createElement("div");
    title.textContent = "AdBlock · Element picker";
    title.setAttribute("style", "font-weight:600;font-size:13px;margin-bottom:8px;color:#22c55e");

    var selLabel = document.createElement("div");
    selLabel.textContent = "Selector";
    selLabel.setAttribute("style", "color:#71717a;text-transform:uppercase;letter-spacing:.08em;font-size:10px;margin-bottom:2px");

    var selBox = document.createElement("div");
    selBox.textContent = selector;
    selBox.setAttribute("style", "font-family:ui-monospace,SFMono-Regular,Menlo,monospace;background:rgba(255,255,255,.05);border-radius:6px;padding:6px 8px;word-break:break-all");

    var ruleLabel = document.createElement("div");
    ruleLabel.textContent = "Rule";
    ruleLabel.setAttribute("style", "color:#71717a;text-transform:uppercase;letter-spacing:.08em;font-size:10px;margin:10px 0 2px");

    var ruleBox = document.createElement("div");
    ruleBox.textContent = domain + "##" + selector;
    ruleBox.setAttribute("style", "font-family:ui-monospace,SFMono-Regular,Menlo,monospace;background:rgba(34,197,94,.08);color:#86efac;border-radius:6px;padding:6px 8px;word-break:break-all");

    var actions = document.createElement("div");
    actions.setAttribute("style", "display:flex;gap:8px;justify-content:flex-end;margin-top:12px");

    var cancel = button("Cancel", false);
    cancel.onclick = function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      if (panel && panel.parentNode) panel.parentNode.removeChild(panel);
      panel = null;
    };
    var confirm = button("Block element", true);
    confirm.onclick = function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      confirm.disabled = true;
      confirm.textContent = "Saving…";
      fetch("/__adblock/cosmetic", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ domain: domain, selector: selector })
      }).then(function (r) { return r.json(); }).then(function (res) {
        if (!res || !res.ok) throw new Error((res && res.error) || "save failed");
        var style = document.createElement("style");
        style.id = "adblock-custom-" + (res.id || Date.now());
        style.textContent = selector + "{display:none!important}";
        document.documentElement.appendChild(style);
        if (el && el.parentNode) el.style.setProperty("display", "none", "important");
        if (panel && panel.parentNode) panel.parentNode.removeChild(panel);
        panel = null;
        var toast = document.createElement("div");
        toast.textContent = "Rule saved · element hidden";
        toast.setAttribute("style", "position:fixed;z-index:2147483647;left:50%;bottom:24px;transform:translateX(-50%);background:#0b0f0e;color:#22c55e;border:1px solid rgba(34,197,94,.4);border-radius:8px;padding:8px 14px;font:12px ui-sans-serif,system-ui,sans-serif");
        document.documentElement.appendChild(toast);
        setTimeout(function () { if (toast.parentNode) toast.parentNode.removeChild(toast); }, 2200);
      }).catch(function (err) {
        confirm.disabled = false;
        confirm.textContent = "Retry";
        ruleBox.textContent = String(err && err.message ? err.message : err);
        ruleBox.style.color = "#fca5a5";
      });
    };
    actions.appendChild(cancel);
    actions.appendChild(confirm);

    panel.appendChild(title);
    panel.appendChild(selLabel);
    panel.appendChild(selBox);
    panel.appendChild(ruleLabel);
    panel.appendChild(ruleBox);
    panel.appendChild(actions);
    document.documentElement.appendChild(panel);
  }

  function onClick(e) {
    if (panel && panel.contains(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    var el = hovered || document.elementFromPoint(e.clientX, e.clientY);
    if (!el || el === document.documentElement || el === document.body) return;
    showPanel(buildSelector(el), el);
  }

  function onKey(e) {
    if (e.key === "Escape") {
      unmount();
      document.removeEventListener("keydown", onKey, true);
    }
  }

  mount();
  document.addEventListener("mousemove", onMove, true);
  document.addEventListener("click", onClick, true);
  document.addEventListener("keydown", onKey, true);
})();
</script>`

// pickerState holds the "armed until" timestamp for element picking.
type pickerState struct {
	armedUntil atomic.Int64
	mitm       bool
}

func newPickerState(mitm bool) *pickerState { return &pickerState{mitm: mitm} }

func (p *pickerState) arm(enabled bool) {
	if enabled {
		p.armedUntil.Store(time.Now().Add(5 * time.Minute).UnixNano())
		return
	}
	p.armedUntil.Store(0)
}

func (p *pickerState) armed() bool {
	until := p.armedUntil.Load()
	return until > 0 && time.Now().UnixNano() < until
}

// injectPicker adds the picker script right before </body> (or </html>).
func injectPicker(html string) string {
	lower := strings.ToLower(html)
	if strings.Contains(lower, pickerInjectMarker) {
		return html
	}
	if idx := strings.LastIndex(lower, "</body>"); idx >= 0 {
		return html[:idx] + pickerScript + html[idx:]
	}
	if idx := strings.LastIndex(lower, "</html>"); idx >= 0 {
		return html[:idx] + pickerScript + html[idx:]
	}
	return html + pickerScript
}
