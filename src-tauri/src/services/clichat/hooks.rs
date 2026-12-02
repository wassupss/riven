// The hooks a CLI chat session runs with: Claude Code's own `http` hook type,
// POSTing each event straight to riven's loopback server (no shell + curl per
// event, which matters for MessageDisplay: it fires several times a second
// while a reply streams and the CLI waits on it).
//
// The settings are the same for every session of a run: the pane and the
// token come from the environment the CLI inherited (RIVEN_PANE,
// RIVEN_HOOK_TOKEN, set by services/mcp for every pty), interpolated by the
// CLI into the headers. Only names listed in allowedEnvVars are expanded.
//
// Pure: the page-facing side is in mod.rs.

use serde_json::{json, Map, Value};

/// Every event the chat view listens to. SessionStart is absent on purpose:
/// 2.1.330 does not run http hooks for it (the session id is known up front
/// anyway, from --session-id / --resume).
pub const EVENTS: &[&str] = &[
  "UserPromptSubmit",
  "Stop",
  "StopFailure",
  "Notification",
  "PreToolUse",
  "PostToolUse",
  "PostToolUseFailure",
  "PermissionRequest",
  "PermissionDenied",
  "MessageDisplay",
  "PreCompact",
  "PostCompact",
  "SessionEnd",
];

/// How long a permission card may stay unanswered before the CLI falls back
/// to its own dialog (reachable through the terminal view).
pub const PERMISSION_TIMEOUT_SECS: u64 = 600;

/// The --settings JSON for a session. `base` is the loopback server's origin.
pub fn settings(base: &str) -> Value {
  let mut hooks = Map::new();
  for ev in EVENTS {
    let timeout = if *ev == "PermissionRequest" { PERMISSION_TIMEOUT_SECS + 5 } else { 5 };
    hooks.insert(
      ev.to_string(),
      json!([{
        "matcher": "",
        "hooks": [{
          "type": "http",
          "url": format!("{base}/clichat?event={ev}"),
          "headers": { "Authorization": "Bearer $RIVEN_HOOK_TOKEN", "X-Riven-Pane": "$RIVEN_PANE" },
          "allowedEnvVars": ["RIVEN_HOOK_TOKEN", "RIVEN_PANE"],
          "timeout": timeout
        }]
      }]),
    );
  }
  json!({ "hooks": hooks })
}

/// A person's answer to a permission card.
#[derive(Clone, Debug, PartialEq)]
pub enum Decision {
  Allow,
  Deny,
  /// The person dismissed the question in riven. Not a denial and not an error:
  /// the agent is told so, and the chat view shows the call as cancelled.
  Cancel,
  /// Allow with a rewritten input: an AskUserQuestion answered from the
  /// chat view (the input plus its `answers`).
  AllowWith(Value),
  /// Answer it in the CLI's own dialog (terminal view): the hook says
  /// nothing and the CLI asks as usual.
  Terminal,
}

impl Decision {
  pub fn parse(s: &str) -> Decision {
    match s {
      "allow" => Decision::Allow,
      "deny" => Decision::Deny,
      "cancel" => Decision::Cancel,
      _ => Decision::Terminal,
    }
  }
}

/// What the agent reads back. The chat view matches these prefixes to show a
/// denied or cancelled call as such (lib/toolOutcome.ts), so keep them in step.
pub const DENIED_MESSAGE: &str = "The user denied this in riven.";
pub const CANCELLED_MESSAGE: &str = "riven: the user cancelled this question.";

/// The hook's answer body, or None for "no opinion" (an empty 204).
pub fn permission_answer(d: Decision) -> Option<Value> {
  let decision = match d {
    Decision::Allow => json!({ "behavior": "allow" }),
    Decision::AllowWith(input) => json!({ "behavior": "allow", "updatedInput": input }),
    Decision::Deny => json!({ "behavior": "deny", "message": DENIED_MESSAGE }),
    Decision::Cancel => json!({ "behavior": "deny", "message": CANCELLED_MESSAGE }),
    Decision::Terminal => return None,
  };
  Some(json!({ "hookSpecificOutput": { "hookEventName": "PermissionRequest", "decision": decision } }))
}

/// The tools whose permission request is not a yes/no:
/// - AskUserQuestion is answered through the hook (allow + the input with
///   `answers`, which 2.1.330 takes and closes its own picker for);
/// - ExitPlanMode ignores a hook's answer (2.1.330 keeps its dialog up), so
///   the hook stays out of it and the chat view drives the TUI's menu.
pub fn is_question(tool: &str) -> bool {
  tool == "AskUserQuestion"
}
pub fn is_plan(tool: &str) -> bool {
  tool == "ExitPlanMode"
}

/// AskUserQuestion's input with the person's answers: `answers` maps each
/// question's text to the chosen label (several joined with ", ", as the
/// CLI's own picker does for a multi-select), or to what they typed.
pub fn question_input(input: &Value, answers: &Map<String, Value>) -> Value {
  let mut out = input.clone();
  let mut picked = Map::new();
  for q in input.get("questions").and_then(Value::as_array).into_iter().flatten() {
    let Some(text) = q.get("question").and_then(Value::as_str) else { continue };
    let a = match answers.get(text) {
      Some(Value::String(s)) => s.trim().to_string(),
      Some(Value::Array(v)) => v.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(", "),
      _ => continue,
    };
    if !a.is_empty() {
      picked.insert(text.to_string(), Value::String(a));
    }
  }
  if let Some(o) = out.as_object_mut() {
    o.insert("answers".into(), Value::Object(picked));
  }
  out
}

/// The events services/mcp/hooks.rs already understands (activity, the
/// session id, the reply notification, the changes timeline): forwarded to
/// it so a CLI chat counts like any other agent pane.
pub fn forwarded(event: &str) -> bool {
  matches!(event, "UserPromptSubmit" | "Stop" | "StopFailure" | "SessionEnd" | "Notification" | "PreToolUse" | "PostToolUse")
}

/// Whether a Notification means the CLI is held up on the person. The idle
/// one ("Claude is waiting for your input", a minute after a turn ends) does
/// not: the pane is free. Marked waiting, it would take no message from an
/// agent, a scheduled job or a phone (they wait for the turn to end, and
/// there is no turn), and the roster would show it as needing an answer.
pub fn notification_waits(kind: Option<&str>) -> bool {
  !matches!(kind, Some("idle_prompt" | "auth_success"))
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn only_a_real_prompt_waits() {
    assert!(!notification_waits(Some("idle_prompt")));
    assert!(!notification_waits(Some("auth_success")));
    assert!(notification_waits(Some("permission_prompt")));
    assert!(notification_waits(Some("elicitation_dialog")));
    // An unnamed one is taken at its word, as before.
    assert!(notification_waits(None));
  }

  #[test]
  fn settings_shape() {
    let v = settings("http://127.0.0.1:5555");
    let h = &v["hooks"]["MessageDisplay"][0]["hooks"][0];
    assert_eq!(h["type"], "http");
    assert_eq!(h["url"], "http://127.0.0.1:5555/clichat?event=MessageDisplay");
    assert_eq!(h["headers"]["X-Riven-Pane"], "$RIVEN_PANE");
    assert_eq!(v["hooks"]["PermissionRequest"][0]["hooks"][0]["timeout"], 605);
    assert!(v["hooks"].get("SessionStart").is_none());
  }

  #[test]
  fn answers() {
    assert_eq!(permission_answer(Decision::parse("allow")).unwrap()["hookSpecificOutput"]["decision"]["behavior"], "allow");
    assert_eq!(permission_answer(Decision::parse("deny")).unwrap()["hookSpecificOutput"]["decision"]["behavior"], "deny");
    assert!(permission_answer(Decision::parse("terminal")).is_none());
    let cancel = permission_answer(Decision::parse("cancel")).unwrap();
    assert_eq!(cancel["hookSpecificOutput"]["decision"]["behavior"], "deny");
    assert_eq!(cancel["hookSpecificOutput"]["decision"]["message"], CANCELLED_MESSAGE);
    assert!(forwarded("Stop") && !forwarded("MessageDisplay"));
  }

  #[test]
  fn question_answers() {
    // The input 2.1.330 sent with the PermissionRequest in the live probe.
    let input = json!({ "questions": [
      { "question": "Which fruit do you prefer?", "header": "Fruit", "multiSelect": false,
        "options": [{ "label": "Apple", "description": "Choose apple" }, { "label": "Banana", "description": "Choose banana" }] },
      { "question": "Which sides?", "header": "Sides", "multiSelect": true, "options": [{ "label": "A" }, { "label": "B" }] }
    ]});
    let mut a = Map::new();
    a.insert("Which fruit do you prefer?".into(), json!("Banana"));
    a.insert("Which sides?".into(), json!(["A", "B"]));
    a.insert("Not asked".into(), json!("x"));
    let v = question_input(&input, &a);
    assert_eq!(v["answers"], json!({ "Which fruit do you prefer?": "Banana", "Which sides?": "A, B" }));
    assert_eq!(v["questions"], input["questions"]);
    let out = permission_answer(Decision::AllowWith(v)).unwrap();
    assert_eq!(out["hookSpecificOutput"]["decision"]["updatedInput"]["answers"]["Which sides?"], "A, B");
    assert!(is_question("AskUserQuestion") && is_plan("ExitPlanMode") && !is_plan("Bash"));
  }
}
