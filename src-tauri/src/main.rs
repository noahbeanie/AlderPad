// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Work around Ubuntu 22.04 AppImage WebKitGTK / Mesa EGL crashes on newer Linux
    // distros (Arch, CachyOS, Fedora, Wayland) before GTK/WebKit spawns WebKitWebProcess.
    #[cfg(target_os = "linux")]
    if std::env::var_os("APPIMAGE").is_some() {
        if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
            std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
        }
        if std::env::var_os("LD_PRELOAD").is_none() {
            let candidates = [
                "/usr/lib/libwayland-client.so.0",
                "/usr/lib64/libwayland-client.so.0",
                "/usr/lib/x86_64-linux-gnu/libwayland-client.so.0",
                "/usr/lib/aarch64-linux-gnu/libwayland-client.so.0",
            ];
            if let Some(host_wayland) = candidates
                .iter()
                .find(|p| std::path::Path::new(p).exists())
            {
                std::env::set_var("LD_PRELOAD", host_wayland);
            }
        }
    }

    alderpad_lib::run()
}
