// The shortcut brings the existing Riven window forward. Float lives in its UI.
use std::{ffi::c_void, sync::OnceLock};
use tauri::{AppHandle, Manager};
static APP: OnceLock<AppHandle> = OnceLock::new();
pub static REGISTERED: OnceLock<bool> = OnceLock::new();

#[repr(C)]
#[derive(Default, Clone, Copy, PartialEq)]
struct Pair(u32, u32);
type Ptr = *mut c_void;
const HOTKEY: Pair = Pair(u32::from_be_bytes(*b"RvnF"), 1);
#[link(name = "Carbon", kind = "framework")]
extern "C" {
  fn GetApplicationEventTarget() -> Ptr;
  fn InstallEventHandler(
    target: Ptr,
    handler: extern "C" fn(Ptr, Ptr, Ptr) -> i32,
    count: u32,
    events: *const Pair,
    data: Ptr,
    out: *mut Ptr,
  ) -> i32;
  fn RegisterEventHotKey(
    code: u32,
    mods: u32,
    id: Pair,
    target: Ptr,
    options: u32,
    out: *mut Ptr,
  ) -> i32;
  fn GetEventParameter(
    event: Ptr,
    name: u32,
    ty: u32,
    actual: *mut u32,
    size: u32,
    used: *mut u32,
    dst: *mut Pair,
  ) -> i32;
}
extern "C" fn pressed(_: Ptr, event: Ptr, _: Ptr) -> i32 {
  let mut id = Pair::default();
  let rc = unsafe {
    GetEventParameter(
      event,
      u32::from_be_bytes(*b"----"),
      u32::from_be_bytes(*b"hkid"),
      std::ptr::null_mut(),
      8,
      std::ptr::null_mut(),
      &mut id,
    )
  };
  if rc != 0 || id != HOTKEY {
    return -9874;
  }
  let Some(app) = APP.get() else { return -9874 };
  let hosts = crate::lifecycle::main_windows(app);
  let active = hosts.iter().find(|h| {
    app
      .get_window(h)
      .is_some_and(|w| w.is_focused().unwrap_or(false))
  });
  if let Some(host) = active.or(hosts.first()) {
    if let Some(w) = app.get_window(host) {
      let _ = w.unminimize();
      let _ = w.show();
      let _ = w.set_focus();
      let action = if active.is_some() { "toggle" } else { "show" };
      crate::commands::emit_ipc(app, host, "float:event", serde_json::json!([action]));
    }
  }
  0
}

// Carbon registers one chord only, with no keyboard monitoring or accessibility permission.
pub fn install(app: &AppHandle) {
  let _ = APP.set(app.clone());
  let ok = unsafe {
    let target = GetApplicationEventTarget();
    let mut key = std::ptr::null_mut();
    let event = Pair(u32::from_be_bytes(*b"keyb"), 5);
    InstallEventHandler(
      target,
      pressed,
      1,
      &event,
      std::ptr::null_mut(),
      std::ptr::null_mut(),
    ) == 0
      && RegisterEventHotKey(0, (1 << 8) | (1 << 11), HOTKEY, target, 0, &mut key) == 0
  };
  let _ = REGISTERED.set(ok);
}
