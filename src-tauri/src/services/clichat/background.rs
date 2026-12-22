// Stop snapshots cover the end of a turn. Transcript events also arrive
// while the turn runs and while the pane is idle between turns.
use super::transcript::tag;
use serde_json::{json, Value};

pub fn running(task: &Value) -> bool {
  matches!(task["status"].as_str(), None | Some("running" | "pending"))
}

pub fn observe(tasks: &mut Vec<Value>, v: &Value, input: Option<&Value>) -> bool {
  let result = &v["toolUseResult"];
  if let Some(id) = result["backgroundTaskId"].as_str() {
    if tasks.iter().any(|b| b["id"] == id) {
      return false;
    }
    let description = input
      .and_then(|i| i["description"].as_str().or_else(|| i["command"].as_str()))
      .and_then(|s| s.lines().next())
      .unwrap_or(id)
      .chars()
      .take(160)
      .collect::<String>();
    tasks.push(json!({"id":id,"description":description,"type":"bash","status":"running"}));
    return true;
  }
  if tasks.is_empty() {
    return false;
  }
  let (id, status) = if result["task_type"].is_string() && result["message"].is_string() {
    (result["task_id"].as_str(), Some("stopped"))
  } else {
    let text = match v["type"].as_str() {
      Some("queue-operation") if v["operation"] == "enqueue" => v["content"].as_str(),
      Some("attachment") if v["attachment"]["type"] == "queued_command" => v["attachment"]["prompt"].as_str(),
      Some("user") if v["origin"]["kind"] == "task-notification" => v["message"]["content"].as_str(),
      _ => None,
    };
    let Some(text) = text.filter(|s| s.trim_start().starts_with("<task-notification>")) else { return false };
    (tag(text, "task-id"), tag(text, "status"))
  };
  let (Some(id), Some(status @ ("completed" | "failed" | "killed" | "stopped" | "cancelled"))) = (id, status) else { return false };
  let Some(task) = tasks.iter_mut().find(|b| b["id"] == id && running(b)) else { return false };
  task["status"] = json!(status);
  true
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn tracks_parallel_commands_until_notification_or_stop() {
    let mut tasks = vec![];
    for id in ["a", "b"] {
      let start = json!({"toolUseResult":{"backgroundTaskId":id}});
      assert!(observe(&mut tasks, &start, Some(&json!({"command":"sleep 5"}))));
      assert!(!observe(&mut tasks, &start, None));
    }
    assert_eq!(tasks[0]["description"], "sleep 5");
    let end = json!({"type":"queue-operation","operation":"enqueue","content":"<task-notification>\n<task-id>a</task-id>\n<status>failed</status></task-notification>"});
    assert!(observe(&mut tasks, &end, None));
    assert!(!observe(&mut tasks, &end, None));
    tasks.retain(running);
    assert_eq!(tasks.len(), 1);
    assert!(observe(&mut tasks, &json!({"toolUseResult":{"task_id":"b","task_type":"bash","message":"stopped"}}), None));
    assert!(!tasks.iter().any(running));
  }
}
