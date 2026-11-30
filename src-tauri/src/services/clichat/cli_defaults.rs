// The model and permission mode the terminal `claude` starts with, read from its
// own settings files, so the chat view shows what the CLI will actually use.
//
// The CLI resolves these from ~/.claude/settings.json, then the project's
// .claude/settings.json, then .claude/settings.local.json; a later file wins. A
// chat that names no model or mode starts the CLI without the flag, so it takes
// the same values by itself: this module only tells the view what they are.

use serde::Serialize;
use serde_json::Value;
use std::path::{Path, PathBuf};

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CliDefaults {
  pub model: Option<String>,
  pub permission_mode: Option<String>,
}

/// The settings files in precedence order (lowest first), for one project.
pub fn files(home: &Path, cwd: Option<&Path>) -> Vec<PathBuf> {
  let mut v = vec![home.join(".claude").join("settings.json")];
  if let Some(c) = cwd {
    v.push(c.join(".claude").join("settings.json"));
    v.push(c.join(".claude").join("settings.local.json"));
  }
  v
}

/// Merge parsed settings, lowest precedence first: a key set in a later layer wins.
pub fn merge(layers: &[Value]) -> CliDefaults {
  let mut out = CliDefaults::default();
  for l in layers {
    if let Some(m) = l.get("model").and_then(Value::as_str).filter(|m| !m.is_empty()) {
      out.model = Some(m.to_string());
    }
    if let Some(p) = l.get("permissions").and_then(|p| p.get("defaultMode")).and_then(Value::as_str).filter(|p| !p.is_empty()) {
      out.permission_mode = Some(p.to_string());
    }
  }
  out
}

/// Read the settings for a project from disk. A missing or unreadable file is
/// simply absent: the CLI would ignore it too.
pub fn read(home: &Path, cwd: Option<&Path>) -> CliDefaults {
  let layers: Vec<Value> = files(home, cwd)
    .iter()
    .filter_map(|p| std::fs::read_to_string(p).ok())
    .filter_map(|s| serde_json::from_str::<Value>(&s).ok())
    .collect();
  merge(&layers)
}

#[cfg(test)]
mod tests {
  use super::*;
  use serde_json::json;

  #[test]
  fn project_settings_win_over_user_settings() {
    let d = merge(&[
      json!({ "model": "opus", "permissions": { "defaultMode": "acceptEdits" } }),
      json!({ "model": "sonnet" }),
    ]);
    assert_eq!(d.model.as_deref(), Some("sonnet"));
    assert_eq!(d.permission_mode.as_deref(), Some("acceptEdits"));
  }

  #[test]
  fn nothing_set_means_nothing_to_show() {
    assert_eq!(merge(&[json!({ "theme": "dark" })]), CliDefaults::default());
    assert_eq!(merge(&[]), CliDefaults::default());
  }

  #[test]
  fn precedence_order_is_user_then_project_then_local() {
    let home = Path::new("/h");
    let cwd = Path::new("/w");
    let f = files(home, Some(cwd));
    assert_eq!(f[0], PathBuf::from("/h/.claude/settings.json"));
    assert_eq!(f[1], PathBuf::from("/w/.claude/settings.json"));
    assert_eq!(f[2], PathBuf::from("/w/.claude/settings.local.json"));
  }

  #[test]
  fn reads_the_real_files_in_a_temp_home() {
    let dir = std::env::temp_dir().join(format!("riven-cli-defaults-{}", std::process::id()));
    let claude = dir.join(".claude");
    std::fs::create_dir_all(&claude).unwrap();
    std::fs::write(claude.join("settings.json"), r#"{"permissions":{"defaultMode":"plan"}}"#).unwrap();
    let d = read(&dir, None);
    assert_eq!(d.permission_mode.as_deref(), Some("plan"));
    assert_eq!(d.model, None);
    let _ = std::fs::remove_dir_all(&dir);
  }
}
