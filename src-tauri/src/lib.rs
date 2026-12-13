use std::sync::Mutex;

use tauri::Manager;
use tauri_plugin_shell::process::CommandChild;
#[cfg(desktop)]
use tauri_plugin_shell::process::CommandEvent;
#[cfg(desktop)]
use tauri_plugin_shell::ShellExt;

/// Holds the running backend sidecar child process so it can be killed on exit.
struct Sidecar(Mutex<Option<CommandChild>>);

#[cfg(desktop)]
mod desktop {
    use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconEvent};
    use tauri::Manager;

    fn show_main_window<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.show();
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
    }

    pub fn setup<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> tauri::Result<()> {
        // ---- Build the tray menu and attach it to the config-defined tray ----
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

        Ok(())
    }
}

#[cfg(desktop)]
fn spawn_sidecar(app: &tauri::AppHandle) -> tauri::Result<()> {
    let data_dir = app.path().app_config_dir().ok();
    let mut cmd = app
        .shell()
        .sidecar("adblock-backend")
        .expect("failed to create 'adblock-backend' sidecar");
    if let Some(dir) = data_dir {
        cmd = cmd.args(["-datadir", dir.to_string_lossy().as_ref()]);
    }
    let (mut rx, child) = cmd.spawn().expect("failed to spawn adblock-backend sidecar");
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

    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .manage(Sidecar(Mutex::new(None)))
        .setup(|app| {
            // Desktop spawns the Go sidecar through the shell plugin. On
            // Android the Kotlin AdBlockVpnService starts it from
            // nativeLibraryDir instead (mobile builds cannot resolve sidecars).
            #[cfg(desktop)]
            {
                desktop::setup(app.handle())?;
                spawn_sidecar(app.handle())?;
            }
            #[cfg(mobile)]
            let _ = app;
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
