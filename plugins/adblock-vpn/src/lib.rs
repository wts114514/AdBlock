//! Android VpnService bridge.
//!
//! The commands themselves are implemented in Kotlin; this crate only wires the
//! Android plugin class into the Tauri application. Desktop builds compile to a
//! no-op plugin so the same application code can target every platform.

use tauri::plugin::{Builder, TauriPlugin};
use tauri::Runtime;

#[cfg(target_os = "android")]
const PLUGIN_IDENTIFIER: &str = "com.adblock.vpn";

/// Initializes the plugin.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("adblock-vpn")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            _api.register_android_plugin(PLUGIN_IDENTIFIER, "AdblockVpnPlugin")?;
            Ok(())
        })
        .build()
}
