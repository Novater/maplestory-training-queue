//! Training queue overlay: a frameless, transparent, always-on-top window that loads the
//! shared Preact overlay UI. It never reads, captures or injects into the game (O7).

use std::sync::Mutex;
use std::time::Duration;

use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager, PhysicalSize, WebviewWindow};
use tauri_plugin_global_shortcut::{Shortcut, ShortcutState};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;
use tq_loopback::{start_url, Loopback, Outcome};

const KEYRING_SERVICE: &str = "training-queue-overlay";
const KEYRING_USER: &str = "session";
const TOGGLE_SHOW: &str = "alt+shift+q";
const TOGGLE_CLICK_THROUGH: &str = "alt+shift+c";

#[derive(Default)]
struct OverlayState {
    /// The window that had focus before a text field took it (O10), as a raw handle.
    previous_foreground: Mutex<Option<isize>>,
    click_through: Mutex<bool>,
}

fn overlay(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window("overlay")
}

// ---------- session token, kept in the OS credential store (Windows Credential Manager) ----------

#[tauri::command]
fn get_token() -> Option<String> {
    keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER)
        .ok()?
        .get_password()
        .ok()
}

#[tauri::command]
fn set_token(token: Option<String>) -> Result<(), String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER).map_err(|e| e.to_string())?;
    match token {
        Some(t) => entry.set_password(&t).map_err(|e| e.to_string()),
        None => match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(e.to_string()),
        },
    }
}

/// Opens the system browser for Google, Discord (or dev) sign-in and waits for the token
/// on a loopback port. Returns the session token or an error code the UI can show.
#[tauri::command]
async fn sign_in(
    app: AppHandle,
    api_base: String,
    provider: String,
    invite: String,
    dev_name: String,
) -> Result<String, String> {
    let lb = Loopback::bind().map_err(|e| e.to_string())?;
    let url = start_url(&api_base, &provider, &invite, &dev_name, lb.port())?;
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| e.to_string())?;
    let outcome = tauri::async_runtime::spawn_blocking(move || lb.wait(Duration::from_secs(300)))
        .await
        .map_err(|e| e.to_string())?;
    if let Some(w) = overlay(&app) {
        let _ = w.show();
    }
    match outcome {
        Outcome::Token(t) => {
            set_token(Some(t.clone()))?;
            let _ = app.emit("signed-in", ());
            Ok(t)
        }
        Outcome::Error(e) => Err(e),
    }
}

// ---------- alerts ----------

#[tauri::command]
fn notify(app: AppHandle, title: String, body: String) {
    let _ = app.notification().builder().title(title).body(body).show();
}

// ---------- window ----------

#[tauri::command]
fn hide_overlay(app: AppHandle) {
    if let Some(w) = overlay(&app) {
        let _ = w.hide();
    }
}

/// "Keep on top of the game": on top and out of the taskbar (the default), or an ordinary
/// window that shows in the taskbar and Alt+Tab.
#[tauri::command]
fn set_on_top(app: AppHandle, on: bool) {
    if let Some(w) = overlay(&app) {
        let _ = w.set_always_on_top(on);
        let _ = w.set_skip_taskbar(!on);
    }
}

/// Fit the window height to the panel so the see-through area doesn't block clicks.
#[tauri::command]
fn fit_height(app: AppHandle, height: f64) {
    if let Some(w) = overlay(&app) {
        let scale = w.scale_factor().unwrap_or(1.0);
        if let Ok(size) = w.inner_size() {
            let h = (height.clamp(80.0, 1200.0) * scale).round() as u32;
            if size.height != h {
                let _ = w.set_size(PhysicalSize::new(size.width, h));
            }
        }
    }
}

/// A text field opened: remember the game window, then take keyboard focus (O10).
#[tauri::command]
fn grab_focus(app: AppHandle, state: tauri::State<OverlayState>) {
    #[cfg(windows)]
    {
        let fg = unsafe { windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow() };
        let own = overlay(&app)
            .and_then(|w| w.hwnd().ok())
            .map(|h| h.0 as isize);
        let fg_raw = fg.0 as isize;
        if fg_raw != 0 && Some(fg_raw) != own {
            *state.previous_foreground.lock().unwrap() = Some(fg_raw);
        }
    }
    #[cfg(not(windows))]
    let _ = &state;
    if let Some(w) = overlay(&app) {
        let _ = w.set_focus();
    }
}

/// The text field closed: hand focus back to the game window.
#[tauri::command]
fn release_focus(state: tauri::State<OverlayState>) {
    let prev = state.previous_foreground.lock().unwrap().take();
    #[cfg(windows)]
    if let Some(raw) = prev {
        use windows::Win32::Foundation::HWND;
        unsafe {
            let _ = windows::Win32::UI::WindowsAndMessaging::SetForegroundWindow(HWND(
                raw as *mut core::ffi::c_void,
            ));
        }
    }
    #[cfg(not(windows))]
    let _ = prev;
}

fn toggle_visible(app: &AppHandle) {
    if let Some(w) = overlay(app) {
        if w.is_visible().unwrap_or(false) {
            let _ = w.hide();
        } else {
            let _ = w.show();
            let _ = app.emit("overlay-shown", ());
        }
    }
}

fn toggle_click_through(app: &AppHandle) {
    let state = app.state::<OverlayState>();
    let mut on = state.click_through.lock().unwrap();
    *on = !*on;
    if let Some(w) = overlay(app) {
        let _ = w.set_ignore_cursor_events(*on);
    }
    let _ = app.emit("click-through", *on);
}

pub fn run() {
    let show: Shortcut = TOGGLE_SHOW.parse().expect("shortcut");
    let click: Shortcut = TOGGLE_CLICK_THROUGH.parse().expect("shortcut");
    tauri::Builder::default()
        // A second launch just shows the running overlay.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = overlay(app) {
                let _ = w.show();
            }
        }))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_shortcuts([show, click])
                .expect("register shortcuts")
                .with_handler(move |app, shortcut, event| {
                    if event.state != ShortcutState::Pressed {
                        return;
                    }
                    if shortcut == &show {
                        toggle_visible(app);
                    } else if shortcut == &click {
                        toggle_click_through(app);
                    }
                })
                .build(),
        )
        .manage(OverlayState::default())
        .invoke_handler(tauri::generate_handler![
            get_token,
            set_token,
            sign_in,
            notify,
            hide_overlay,
            fit_height,
            grab_focus,
            release_focus,
            set_on_top
        ])
        .setup(|app| {
            // Tray menu: the overlay is hidden from the taskbar, so this is how to quit.
            let show_item = MenuItem::with_id(
                app,
                "show",
                "Show or hide overlay (Alt+Shift+Q)",
                true,
                None::<&str>,
            )?;
            let click_item = MenuItem::with_id(
                app,
                "click",
                "Toggle click-through (Alt+Shift+C)",
                true,
                None::<&str>,
            )?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_item, &click_item, &quit_item])?;
            let mut tray = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("Maya’s House")
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => toggle_visible(app),
                    "click" => toggle_click_through(app),
                    "quit" => app.exit(0),
                    _ => {}
                });
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.build(app)?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running the overlay");
}
