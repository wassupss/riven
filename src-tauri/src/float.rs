// Float shares the opener's JS process (and therefore its live sessions).
// Only the native window, visibility and the macOS hot key live here.
use tauri::{AppHandle, Manager};

pub fn owner(label: &str) -> Option<&str> {
  label.strip_prefix("pop-")?.strip_suffix("-float").filter(|s| crate::lifecycle::main_label(s))
}

pub fn hide(app: &AppHandle, label: &str) {
  if let Some(w) = app.get_window(label) {
    let focused = w.is_focused().unwrap_or(false);
    let _ = w.hide();
    if let Some(parent) = owner(label) {
      crate::commands::emit_ipc(app, parent, "float:event", serde_json::json!(["hidden"]));
    }
    #[cfg(target_os = "macos")]
    mac::restore(focused);
  }
}

#[cfg(target_os = "macos")]
pub mod mac {
  use super::*;
  use objc2_app_kit::{NSApplicationActivationOptions, NSRunningApplication, NSWorkspace};
  use std::ffi::c_void;
  use std::sync::{OnceLock, atomic::{AtomicI32, Ordering}};

  use objc2_app_kit::{NSColor, NSEvent, NSWindow, NSWindowStyleMask};
  use objc2_foundation::{NSPoint, NSRect, NSSize};
  use std::{cell::RefCell, collections::HashMap};

  struct Expanded {
    frame: NSRect,
    min: NSSize,
    style: NSWindowStyleMask,
    level: isize,
  }
  thread_local! {
    static FOLDED: RefCell<HashMap<String, Expanded>> = RefCell::new(HashMap::new());
  }

  pub fn forget(label: &str) {
    FOLDED.with_borrow_mut(|m| m.remove(label));
  }

  pub fn folded(label: &str) -> bool {
    FOLDED.with_borrow(|m| m.contains_key(label))
  }

  // Synchronous webview commands run on the UI thread. Restore the exact
  // previous frame, even when the user moves the collapsed button.
  pub fn fold(w: &tauri::Window, action: &str) -> bool {
    if objc2::MainThreadMarker::new().is_none() { return false; }
    let Ok(raw) = w.ns_window() else { return false };
    // SAFETY: Tauri owns this NSWindow for the duration of the command.
    let ns = unsafe { &*raw.cast::<NSWindow>() };
    let key = w.label();
    let side = 62.;
    match action {
      "collapse" => {
        if folded(key) { return true; }
        if ns.styleMask().contains(NSWindowStyleMask::FullScreen) { return false; }
        let frame = ns.frame();
        let prev = Expanded { frame, min: ns.minSize(), style: ns.styleMask(), level: ns.level() };
        FOLDED.with_borrow_mut(|m| m.insert(key.to_owned(), prev));
        let mut point = NSPoint::new(frame.origin.x + frame.size.width - side, frame.origin.y);
        if let Some(screen) = ns.screen() {
          let r = screen.visibleFrame();
          point.x = point.x.clamp(r.origin.x, r.origin.x + (r.size.width - side).max(0.));
          point.y = point.y.clamp(r.origin.y, r.origin.y + (r.size.height - side).max(0.));
        }
        ns.setMinSize(NSSize::new(1., 1.));
        ns.setStyleMask(NSWindowStyleMask::Borderless);
        ns.setHasShadow(false);
        ns.setOpaque(false);
        ns.setBackgroundColor(Some(&NSColor::clearColor()));
        ns.setLevel(3); // NSFloatingWindowLevel
        ns.setFrame_display(NSRect::new(point, NSSize::new(side, side)), true);
      }
      "move" if folded(key) => {
        let point = NSEvent::mouseLocation();
        ns.setFrameOrigin(NSPoint::new(point.x - side / 2., point.y - side / 2.));
      }
      "expand" => {
        let Some(prev) = FOLDED.with_borrow_mut(|m| m.remove(key)) else { return true };
        ns.setStyleMask(prev.style);
        ns.setMinSize(prev.min);
        ns.setLevel(prev.level);
        ns.setHasShadow(true);
        ns.setFrame_display(prev.frame, true);
        if let Some((bg, _)) = *crate::shared().pop_theme.lock().unwrap() {
          let _ = w.set_background_color(Some(bg));
        }
        let _ = w.set_focus();
      }
      _ => return false,
    }
    true
  }

  static APP: OnceLock<AppHandle> = OnceLock::new();
  static PREVIOUS: AtomicI32 = AtomicI32::new(0);
  pub static REGISTERED: OnceLock<bool> = OnceLock::new();

  pub fn restore(focused: bool) {
    let pid = PREVIOUS.swap(0, Ordering::Relaxed);
    if focused && pid > 0 {
      if let Some(prev) = NSRunningApplication::runningApplicationWithProcessIdentifier(pid) {
        #[allow(deprecated)]
        prev.activateWithOptions(NSApplicationActivationOptions::ActivateIgnoringOtherApps);
      }
    }
  }

  #[repr(C)]
  #[derive(Default, Clone, Copy, PartialEq)]
  struct Pair(u32, u32);
  type Ptr = *mut c_void;
  const HOTKEY: Pair = Pair(u32::from_be_bytes(*b"RvnF"), 1);
  #[link(name = "Carbon", kind = "framework")]
  extern "C" {
    fn GetApplicationEventTarget() -> Ptr;
    fn InstallEventHandler(target: Ptr, handler: extern "C" fn(Ptr, Ptr, Ptr) -> i32, count: u32, events: *const Pair, data: Ptr, out: *mut Ptr) -> i32;
    fn RegisterEventHotKey(code: u32, mods: u32, id: Pair, target: Ptr, options: u32, out: *mut Ptr) -> i32;
    fn GetEventParameter(event: Ptr, name: u32, ty: u32, actual: *mut u32, size: u32, used: *mut u32, dst: *mut Pair) -> i32;
  }
  extern "C" fn pressed(_: Ptr, event: Ptr, _: Ptr) -> i32 {
    let mut id = Pair::default();
    let rc = unsafe { GetEventParameter(event, u32::from_be_bytes(*b"----"), u32::from_be_bytes(*b"hkid"),
      std::ptr::null_mut(), 8, std::ptr::null_mut(), &mut id) };
    if rc != 0 || id != HOTKEY { return -9874; }
    let Some(app) = APP.get() else { return -9874 };
    let hosts = crate::lifecycle::main_windows(app);
    let active = hosts.iter().find(|h| app.get_window(h).is_some_and(|w| w.is_focused().unwrap_or(false)));
    let existing = hosts.iter().find(|h| app.get_window(&format!("pop-{h}-float")).is_some());
    if let Some(host) = existing.or(active).or(hosts.first()) {
      let pid = NSWorkspace::sharedWorkspace().frontmostApplication().map(|a| a.processIdentifier()).unwrap_or(0);
      if pid != std::process::id() as i32 { PREVIOUS.store(pid, Ordering::Relaxed); }
      let label = format!("pop-{host}-float");
      if !folded(&label) && app.get_window(&label).is_some_and(|w| w.is_focused().unwrap_or(false)) {
        hide(app, &label);
      } else {
        crate::commands::emit_ipc(app, host, "float:event", serde_json::json!(["show"]));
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
      InstallEventHandler(target, pressed, 1, &event, std::ptr::null_mut(), std::ptr::null_mut()) == 0
        && RegisterEventHotKey(0, (1 << 8) | (1 << 11), HOTKEY, target, 0, &mut key) == 0
    };
    let _ = REGISTERED.set(ok);
  }
}

#[cfg(test)]
mod tests {
  #[test]
  fn only_float_windows_have_an_owner() {
    assert_eq!(super::owner("pop-w12-float"), Some("w12"));
    for label in ["w1", "pop-w1-1", "pop-w-float", "pop-auth-float", "pop-w1-1-float"] {
      assert_eq!(super::owner(label), None);
    }
  }
}
