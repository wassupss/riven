// The session's own logic (hooks in, transcript in, events out) run against
// timelines recorded from the real CLI (probe.rs, Claude Code 2.1.337): the
// hook bodies in the order and shape it sent them, the transcript records as
// it wrote them. No pty and no page: what the page would have been sent is
// read back from SENT.

use super::*;
use std::io::Write;

struct Run {
  key: String,
  sess: Arc<Mutex<Sess>>,
  path: PathBuf,
  last: Option<String>,
}

impl Run {
  fn new(name: &str) -> Run {
    let key = format!("replay-{name}-{}", std::process::id());
    let path = std::env::temp_dir().join(format!("{key}.jsonl"));
    let _ = std::fs::remove_file(&path);
    let opts = StartOpts { cwd: "/w".into(), ..Default::default() };
    let sess = Arc::new(Mutex::new(Sess::new(key.clone(), "main".into(), "s".into(), opts, path.clone(), Vec::new(), None, false)));
    Run { key, sess, path, last: None }
  }

  fn hook(&self, event: &str, body: Value) {
    session_hook(&self.sess, &self.key, event, &body.to_string());
  }

  fn prompt(&self, text: &str) {
    self.hook("UserPromptSubmit", json!({ "session_id": "s", "prompt": text }));
  }

  fn delta(&self, id: &str, index: u64, last: bool, delta: &str) {
    self.hook("MessageDisplay", json!({ "message_id": id, "index": index, "final": last, "delta": delta }));
  }

  fn stop(&self, reply: &str) {
    self.hook("Stop", json!({ "last_assistant_message": reply, "background_tasks": [] }));
  }

  // One transcript record, chained to the one before it.
  fn record(&mut self, uuid: &str, mut rec: Value) {
    rec["uuid"] = json!(uuid);
    rec["parentUuid"] = json!(self.last);
    self.last = Some(uuid.to_string());
    let mut f = std::fs::OpenOptions::new().create(true).append(true).open(&self.path).unwrap();
    writeln!(f, "{rec}").unwrap();
  }
  fn user(&mut self, uuid: &str, text: &str) {
    self.record(uuid, json!({ "type": "user", "message": { "role": "user", "content": text } }));
  }
  fn reply(&mut self, uuid: &str, text: &str) {
    self.record(uuid, json!({ "type": "assistant", "message": { "id": format!("msg-{uuid}"), "content": [{ "type": "text", "text": text }] } }));
  }
  fn tool(&mut self, uuid: &str) {
    self.record(uuid, json!({ "type": "assistant", "message": { "id": format!("msg-{uuid}"), "content": [{ "type": "tool_use", "id": uuid, "name": "Read", "input": {} }] } }));
  }
  fn turn_end(&mut self, uuid: &str) {
    self.record(uuid, json!({ "type": "system", "subtype": "turn_duration", "durationMs": 700 }));
  }

  fn pump(&self) {
    pump(&mut lock(&self.sess));
  }

  fn busy(&self) -> bool {
    lock(&self.sess).busy
  }

  // What the page was sent, of one kind, in order.
  fn sent(&self, kind: &str) -> Vec<Value> {
    SENT.lock().unwrap().iter().filter(|e| e["key"] == self.key.as_str() && e["kind"] == kind).cloned().collect()
  }
  fn previews(&self) -> Vec<String> {
    self.sent("preview").iter().map(|e| e["text"].as_str().unwrap_or("").to_string()).collect()
  }
  fn replies(&self) -> Vec<String> {
    self.sent("turnDone").iter().map(|e| e["reply"].as_str().unwrap_or("").to_string()).collect()
  }
}

impl Drop for Run {
  fn drop(&mut self) {
    let _ = std::fs::remove_file(&self.path);
  }
}

// text -> tool -> text -> tool -> text. Every message of the turn streams,
// as its own markdown; before, only the first one of the first turn did.
#[test]
fn every_message_of_a_turn_streams() {
  let mut r = Run::new("stream");
  r.prompt("read both files");
  r.user("u1", "read both files");
  r.pump();
  r.delta("m1", 0, true, "I'm going to read **both** files.");
  r.reply("a1", "I'm going to read **both** files.");
  r.tool("t1");
  r.pump();
  r.delta("m2", 0, false, "## Result\n\n");
  r.delta("m2", 1, true, "| a | b |\n|---|---|\n");
  assert_eq!(r.previews(), ["I'm going to read **both** files.", "## Result\n\n", "## Result\n\n| a | b |\n|---|---|\n"]);
  r.stop("## Result\n\n| a | b |\n|---|---|\n");
  r.reply("a2", "## Result\n\n| a | b |\n|---|---|\n");
  r.turn_end("d1");
  r.pump();
  assert!(!r.busy());
  assert_eq!(r.replies().len(), 1);

  // The next turn streams as well (the first reply is not what it has to extend).
  r.prompt("and now?");
  r.delta("m3", 0, true, "Nothing more.");
  assert_eq!(r.previews().last().map(String::as_str), Some("Nothing more."));
}

// A message typed while a turn runs, held by the CLI until that turn is over
// (probe: UserPromptSubmit at 4.18s, Stop at 4.99s, the queued prompt's own
// turn from 4.99s to its Stop at 5.66s, with no UserPromptSubmit of its own).
#[test]
fn a_queued_prompt_keeps_the_pane_busy_through_its_own_turn() {
  let mut r = Run::new("queued");
  r.prompt("Write a 250-word essay about rivers.");
  r.user("u1", "Write a 250-word essay about rivers.");
  r.delta("m1", 0, false, "# Rivers\n\n");
  r.prompt("After that, say only the word pineapple.");
  r.delta("m1", 4, true, "The end.");
  r.stop("# Rivers\n\nThe end.");
  // The first turn's Stop is not the end: nothing is answered yet.
  assert!(r.busy());
  assert!(r.replies().is_empty());
  r.reply("a1", "# Rivers\n\nThe end.");
  r.turn_end("d1");
  r.user("u2", "After that, say only the word pineapple.");
  r.pump();
  assert!(r.busy());
  r.delta("m2", 0, true, "pineapple");
  assert_eq!(r.previews().last().map(String::as_str), Some("pineapple"));
  r.stop("pineapple");
  assert!(!r.busy());
  // Whoever waits for the turn gets the answer to the last thing asked.
  assert_eq!(r.replies(), ["pineapple"]);
}

// The same, but the CLI handed the queued message to the model inside the
// running turn ("send now", a tool boundary): one turn, one Stop.
#[test]
fn a_prompt_taken_into_the_running_turn_ends_with_it() {
  let mut r = Run::new("folded");
  r.prompt("Run sleep 12, then reply done.");
  r.user("u1", "Run sleep 12, then reply done.");
  r.prompt("Also end your reply with the word pineapple.");
  r.user("u2", "Also end your reply with the word pineapple.");
  r.pump();
  r.stop("done pineapple");
  assert!(r.busy());
  r.reply("a1", "done pineapple");
  r.turn_end("d1");
  r.pump();
  assert!(r.busy());
  // No turn of its own shows up: that Stop was the end.
  lock(&r.sess).handoff.as_mut().unwrap().0 = Instant::now() - HANDOFF_WAIT - Duration::from_millis(100);
  r.pump();
  assert!(!r.busy());
  assert_eq!(r.replies(), ["done pineapple"]);
}

// The transcript closes the turn and the Stop hook never arrives.
#[test]
fn a_turn_whose_stop_hook_was_lost_still_ends() {
  let mut r = Run::new("lost-stop");
  r.prompt("Say ok.");
  r.user("u1", "Say ok.");
  r.reply("a1", "ok");
  r.turn_end("d1");
  r.pump();
  assert!(r.busy());
  lock(&r.sess).turn_ended = Some(Instant::now() - LOST_STOP - Duration::from_millis(100));
  r.pump();
  assert!(!r.busy());
  assert_eq!(r.replies(), ["ok"]);
  // The end of the turn before, landing after the next message was typed in
  // (and before the CLI took it), is not the end of that message's turn.
  lock(&r.sess).busy = true;
  r.turn_end("d1b");
  r.pump();
  assert!(lock(&r.sess).turn_ended.is_none());
  // A Stop in time is the ordinary end: nothing fires twice.
  let mut r = Run::new("stop-in-time");
  r.prompt("Say ok.");
  r.user("u1", "Say ok.");
  r.stop("ok");
  r.reply("a1", "ok");
  r.turn_end("d1");
  r.pump();
  assert!(lock(&r.sess).turn_ended.is_none());
  assert_eq!(r.replies(), ["ok"]);
}

// A subagent's hooks are about the subagent.
#[test]
fn a_subagents_hooks_do_not_touch_the_turn() {
  let r = Run::new("sub");
  r.prompt("delegate it");
  r.hook("MessageDisplay", json!({ "agent_id": "a1", "message_id": "x", "index": 0, "delta": "the subagent thinking aloud" }));
  r.hook("Stop", json!({ "agent_id": "a1", "last_assistant_message": "sub done" }));
  assert!(r.busy());
  assert!(r.previews().is_empty() && r.replies().is_empty());
  // Nor is a process on its way out the end of the turn of the one that replaced it.
  r.hook("SessionEnd", json!({ "reason": "prompt_input_exit" }));
  assert!(r.busy());
}

// An interrupt takes its cards down with it, and says so to the page.
#[test]
fn an_interrupt_takes_its_card_down() {
  let r = Run::new("card");
  r.prompt("touch a file");
  let (tx, rx) = mpsc::channel();
  {
    let mut st = lock(&r.sess);
    st.perms.push(Pending { id: "p1".into(), ask: Ask::Permission, tool: "Bash".into(), input: json!({ "command": "touch a" }), tx });
    all().insert(r.key.clone(), r.sess.clone());
  }
  interrupt(&r.key);
  all().remove(&r.key);
  assert_eq!(rx.try_recv().ok(), Some(Decision::Terminal));
  assert_eq!(r.sent("permissionDone").len(), 1);
  assert!(!r.busy());
  assert_eq!(r.sent("turnDone")[0]["interrupted"], true);
}

// Race Esc against the individual writes deterministically. Test the same
// generation check as the async writer, without sleeping for a paste delay.
#[test]
fn escape_invalidates_every_remaining_write_but_not_the_next_message() {
  let r = Run::new("cancel-paste");
  all().insert(r.key.clone(), r.sess.clone());
  let batch = {
    let mut st = lock(&r.sess);
    st.busy = true;
    st.unsent = Some((Instant::now(), "first".into(), 0, 5));
    st.typing.clone()
  };
  assert!(write_batch(&r.key, &batch, "first\nline".into(), true));
  assert_eq!(lock(&r.sess).draft_lines, Some(2));
  interrupt(&r.key);
  assert!(!r.busy());
  assert_eq!(r.sent("turnDone")[0]["interrupted"], true);
  let next = {
    let st = lock(&r.sess);
    assert!(st.unsent.is_none() && st.draft_lines.is_none() && st.steered.is_none());
    st.typing.clone()
  };
  assert!(write_batch(&r.key, &next, "second".into(), true));
  assert!(!write_batch(&r.key, &batch, "image".into(), true));
  assert!(!write_batch(&r.key, &batch, "\r".into(), false));
  assert!(!write_batch(&r.key, &batch, "\x1b".into(), false));
  assert!(write_batch(&r.key, &next, "\r".into(), false));
  assert!(lock(&r.sess).draft_lines.is_none());
  all().remove(&r.key);
}

#[test]
fn escape_drops_cold_start_and_relaunch_queues() {
  let r = Run::new("cancel-cold");
  all().insert(r.key.clone(), r.sess.clone());
  send(&r.key, "held".into(), Vec::new());
  assert_eq!(lock(&r.sess).queue.len(), 1);
  interrupt(&r.key);
  assert!(lock(&r.sess).queue.is_empty());
  assert_eq!(r.sent("state").last().unwrap()["queue"], 0);
  assert_eq!(r.sent("turnDone")[0]["interrupted"], true);
  all().remove(&r.key);
  handoffs().insert(r.key.clone(), vec![Outgoing { text: "wake".into(), ..Default::default() }]);
  interrupt(&r.key);
  assert!(!handoffs().contains_key(&r.key));
}
