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

#[test]
fn codex_images_are_read_by_record_and_user_index_after_resume() {
  let r = Run::new("codex-images");
  all().insert(r.key.clone(), r.sess.clone());
  let line = json!({"type":"response_item","payload":{
    "type":"message","role":"user","content":[
      {"type":"input_image","image_url":"data:image/png;base64,hidden"},
      {"type":"input_text","text":"첨부"},
      {"type":"input_image","image_url":"data:image/png;base64,AAAA"},
      {"type":"input_image","image_url":"data:image/jpeg;base64,BBBB"},
      {"type":"input_image","image_url":"https://example.invalid/image.png"}
    ],
    "internal_chat_message_metadata_passthrough":{"content_item_metadata":[{"provenance":{"type":"harness"}}]}
  }}).to_string();
  std::fs::write(&r.path, format!("{{}}\r\n\n{}", &line[..12])).unwrap();
  for pass in 0..2 {
    let mut st = lock(&r.sess);
    st.codex = Some(codex::Translator::default());
    st.tail = Tail::new(r.path.clone());
    st.store = Store::default();
    pump_transcript(&mut st);
    if pass == 0 {
      let mut file = std::fs::OpenOptions::new().append(true).open(&r.path).unwrap();
      writeln!(file, "{}\r", &line[12..]).unwrap();
      pump_transcript(&mut st);
    }
    let items = st.store.branch();
    assert!(matches!(&items[..], [Item::User { images: 3, .. }]));
    let id = items[0].key().split(':').next().unwrap();
    drop(st);
    assert_eq!(image(&r.key, id, 0).as_deref(), Some("data:image/png;base64,AAAA"));
    assert_eq!(image(&r.key, id, 1).as_deref(), Some("data:image/jpeg;base64,BBBB"));
    assert!(image(&r.key, id, 2).is_none());
    assert!(image(&r.key, id, 3).is_none());
    assert!(image(&r.key, "codex-1", 0).is_none());
  }
  std::fs::write(&r.path, "{}\n").unwrap();
  pump_transcript(&mut lock(&r.sess));
  assert!(lock(&r.sess).codex.as_ref().unwrap().image_records.is_empty());
  all().remove(&r.key);
}

#[test]
fn claude_escape_holds_the_next_send_until_the_restored_prompt_is_cleared() {
  let r = Run::new("escape-restore");
  all().insert(r.key.clone(), r.sess.clone());
  r.prompt("첫 질문\n두 번째 줄");
  {
    let mut st = lock(&r.sess);
    st.ready = true;
    st.claude_prompt = Some(ClaudePrompt::new(&Outgoing { text: "첫 질문\n두 번째 줄".into(), images: vec![], now: false }));
  }
  interrupt(&r.key);
  r.prompt("첫 질문\n두 번째 줄");
  assert!(!r.busy());
  send(&r.key, "다음 질문".into(), vec![]);
  all().remove(&r.key);
  let mut st = lock(&r.sess);
  assert!(!st.ready);
  assert_eq!(st.queue.len(), 1);
  assert_eq!(st.queue[0].text, "다음 질문");
  let reset = st.after_escape.as_mut().unwrap();
  let rule = "─".repeat(30);
  let screen = |text: &str| format!("{rule}\n❯ {text}\n{rule}");
  let settled = Instant::now() - Duration::from_secs(2);
  assert_eq!(reset.check(&screen("")), ResetAction::Wait);
  reset.since = settled;
  assert_eq!(reset.check(&screen("첫 질문 수정함")), ResetAction::Held);
  assert_eq!(reset.check(&screen("첫 질문\n  두 번째 줄")), ResetAction::Clear("\x05\x15\x15\x15".into()));
  assert_eq!(reset.check(&screen("")), ResetAction::Wait);
  reset.since = settled;
  assert_eq!(reset.check(&screen("")), ResetAction::Free);
}

#[test]
fn terminal_escape_releases_a_queued_send_only_after_the_box_is_empty() {
  let r = Run::new("terminal-escape");
  all().insert(r.key.clone(), r.sess.clone());
  set_terminal(&r.key, true);
  r.prompt("old question");
  keys(&r.key, "\x1b".into());
  set_terminal(&r.key, false);
  send(&r.key, "new question".into(), vec![]);
  let rule = "─".repeat(30);
  let frame = |st: &mut Sess, status: &str, text: &str| {
    pump_with_screen(st, |_| Some(format!("{status}\n{rule}\n❯ {text}\n{rule}")));
  };
  let mut st = lock(&r.sess);
  let past = Instant::now() - Duration::from_secs(2);
  st.started = past - READY_TIMEOUT;
  st.terminal_interrupt = Some(past);
  st.after_escape.as_mut().unwrap().since = past;
  frame(&mut st, "✻ Thinking… (3s · esc to interrupt)", "");
  assert!(st.busy && !st.ready);
  assert_eq!(st.queue.len(), 1);
  frame(&mut st, "", "old question");
  assert!(!st.busy && !st.ready);
  assert_eq!(st.after_escape.as_ref().unwrap().attempts, 1);
  assert_eq!(st.queue[0].text, "new question");
  st.after_escape.as_mut().unwrap().since = past;
  frame(&mut st, "", "");
  assert!(st.ready && st.busy && st.queue.is_empty());
  assert_eq!(st.unsent.as_ref().unwrap().1, "new question");
  assert_eq!(r.sent("turnDone").len(), 1);
  drop(st);
  all().remove(&r.key);
}

#[test]
fn terminal_interrupt_with_duration_does_not_erase_manual_edits() {
  let mut r = Run::new("terminal-edits");
  all().insert(r.key.clone(), r.sess.clone());
  set_terminal(&r.key, true);
  r.prompt("hello");
  r.user("u", "hello");
  r.pump();
  keys(&r.key, "\x03".into());
  keys(&r.key, "x".into());
  r.user("i", "[Request interrupted by user]");
  r.turn_end("t");
  r.pump();
  assert!(!r.busy());
  set_terminal(&r.key, false);
  let mut st = lock(&r.sess);
  let rule = "─".repeat(30);
  st.terminal_interrupt = Some(Instant::now() - Duration::from_secs(2));
  st.after_escape.as_mut().unwrap().since = Instant::now() - Duration::from_secs(2);
  pump_with_screen(&mut st, |_| Some(format!("{rule}\n❯ hello\n{rule}")));
  assert_eq!(st.blocked, Some("claudeDraft"));
  assert!(!st.ready);
  drop(st);
  all().remove(&r.key);
}

#[test]
fn terminal_escape_does_not_run_into_the_next_bracketed_paste() {
  let r = Run::new("terminal-paste");
  all().insert(r.key.clone(), r.sess.clone());
  set_terminal(&r.key, true);
  lock(&r.sess).ready = true;
  keys(&r.key, "\x1b[27u".into());
  set_terminal(&r.key, false);
  send(&r.key, "next".into(), vec![]);
  let rule = "─".repeat(30);
  let mut st = lock(&r.sess);
  pump_with_screen(&mut st, |_| Some(format!("{rule}\n❯ \n{rule}")));
  assert!(!st.ready && !st.busy);
  assert_eq!(st.queue[0].text, "next");
  assert_eq!(message_writes(&st.queue[0]).0, ["\x1b[200~next\x1b[201~"]);
  drop(st);
  all().remove(&r.key);
}

// Codex replaces the input with an MCP form. The last non-option › is
// the user's previous message, with a finished table and tool log above it.
const APP_APPROVAL: &str = "› shadcn 확인해줘
• 적용했습니다.
  컴포넌트      적용 내용
  ──────────    ───────────────────
  Plan          작업 계획
  ▸ Running cd project && node test.mjs
  ▸ Ran cd project && node test.mjs (exit 1)
› Float 개선해줘 [Image #1]
• 확인하겠습니다.
  ▸ 3 tool calls · Calling 테스트 앱 상태 확인 (environment local)

  Field 1/1
  Server: cua_repl (environment local)

  Allow Computer Use to use \"Riven Choices Test\"?

  App: Riven Choices Test

  › 1. Allow                   Run the tool and continue
    2. Allow for this session  Run the tool and remember this choice for this session
    3. Always allow            Allow this tool call for this app
    4. Cancel                  Cancel this tool call
  enter to submit | esc to cancel
   ";

#[test]
fn codex_approval_is_not_the_previous_reply() {
  assert_eq!(codex::extract(APP_APPROVAL), None);
  assert_eq!(codex::extract_tail(APP_APPROVAL), None);
}

#[test]
fn codex_approval_is_actionable_on_first_frame_and_resumes_afterwards() {
  let r = Run::new("codex-approval");
  let mut st = lock(&r.sess);
  st.codex = Some(codex::Translator::default());
  st.busy = true;
  st.turn_open = true;
  st.preview = Some("stale".into());
  pump_with_screen(&mut st, |_| Some(APP_APPROVAL.into()));
  assert!(!st.ready && !st.held && st.busy);
  let menu = st.menu.as_ref().expect("approval choices");
  assert_eq!(menu.options.len(), 4);
  assert_eq!(menu.selected, 0);
  assert!(menu.title.contains("Allow Computer Use"));
  assert!(menu.title.contains("App: Riven Choices Test"));
  assert!(!menu.title.contains("Running cd"));
  assert!(menu.options[2].label.starts_with("Always allow"));
  assert!(st.preview.is_none());
  assert_eq!(r.sent("state").last().unwrap()["waiting"], true);
  pump_with_screen(&mut st, |_| Some(APP_APPROVAL.into()));
  assert_eq!(r.sent("state").len(), 1);
  pump_with_screen(&mut st, |_| Some("› Float 개선해줘\n• 다음 응답\n› Ask Codex to do anything\n  ? for shortcuts".into()));
  assert!(st.menu.is_none() && st.ready && st.busy);
  assert_eq!(r.sent("state").last().unwrap()["waiting"], false);
  assert_eq!(st.preview.as_deref(), Some("다음 응답"));
}

#[test]
fn codex_terminal_pick_follows_the_live_cursor_and_survives_switching_views() {
  let r = Run::new("codex-terminal-pick");
  let mut st = lock(&r.sess);
  st.codex = Some(codex::Translator::default());
  st.terminal = true;
  st.busy = true;
  pump_with_screen(&mut st, |_| Some(APP_APPROVAL.into()));
  let moved = APP_APPROVAL.replace("› 1.", "  1.").replace("  2. Allow", "› 2. Allow");
  track_terminal_pick(&mut st, "\x1b[B", |_| panic!("navigation must not read the screen"));
  track_terminal_pick(&mut st, "\r", |_| Some(moved.clone()));
  pump_with_screen(&mut st, |_| Some(moved.clone()));
  assert!(r.sent("terminalChoice").is_empty());
  track_terminal_pick(&mut st, "\x1b", |_| None);
  assert!(st.terminal_pick.is_none());
  track_terminal_pick(&mut st, "\r", |_| Some(moved));
  st.terminal = false;
  for _ in 0..2 {
    pump_with_screen(&mut st, |_| Some("› hello\n• reply\n› Ask Codex to do anything\n  ? for shortcuts".into()));
  }
  let events = r.sent("terminalChoice");
  assert_eq!(events.len(), 1);
  assert!(events[0]["answer"].as_str().unwrap().starts_with("Allow for this session"));
  assert!(events[0]["question"].as_str().unwrap().contains("Allow Computer Use"));
  assert!(st.menu.is_none());
}

#[test]
fn codex_approval_keeps_the_actual_selection_and_does_not_reuse_old_lists() {
  let r = Run::new("codex-approval-selection");
  let mut st = lock(&r.sess);
  st.codex = Some(codex::Translator::default());
  st.busy = true;
  let moved = APP_APPROVAL.replace("› 1.", "  1.").replace("  4. Cancel", "› 4. Cancel");
  pump_with_screen(&mut st, |_| Some(moved));
  assert_eq!(st.menu.as_ref().unwrap().selected, 3);
  let partial = "› 1. earlier\n  2. previous\n  Field 1/1\n  Allow access?\n  enter to submit | esc to cancel";
  pump_with_screen(&mut st, |_| Some(partial.into()));
  assert_eq!(st.blocked, Some("menu"));
  assert!(st.menu.is_none() && st.preview.is_none() && !st.ready);
}

#[test]
fn codex_tool_statuses_are_not_streamed_after_a_table() {
  for row in ["Running npm test", "Ran npm test (exit 1)", "Explored files", "Calling app"] {
    let frame = format!("› 질문\n• 답변\n  ───────\n  ▸ {row}\n› Ask Codex to do anything\n  ? for shortcuts");
    assert_eq!(codex::extract(&frame), None);
  }
  let frame = "› 질문\n• 안내\n  enter to submit | esc to cancel\n› Ask Codex to do anything\n  ? for shortcuts";
  assert!(!codex::submit_form(frame));
  assert_eq!(codex::bottom(frame), codex::Bottom::Free);
}

#[test]
fn queued_messages_wait_for_approval_and_then_one_turn_each() {
  let r = Run::new("queued-fifo");
  all().insert(r.key.clone(), r.sess.clone());
  {
    let mut st = lock(&r.sess);
    st.codex = Some(codex::Translator::default());
    st.busy = true;
    st.turn_open = true;
    pump_with_screen(&mut st, |_| Some(APP_APPROVAL.into()));
  }
  send(&r.key, "first".into(), vec![]);
  send(&r.key, "second".into(), vec![]);
  let mut st = lock(&r.sess);
  let idle = |st: &mut Sess| pump_with_screen(st, |_| Some("› Ask Codex to do anything\n  ? for shortcuts".into()));
  assert_eq!(st.queue.len(), 2);
  idle(&mut st);
  // A free input during a turn is not the end of the turn.
  assert_eq!(st.queue.len(), 2);
  assert!(st.unsent.is_none());
  finish_turn(&mut st, None, None, false);
  idle(&mut st);
  assert_eq!(st.queue.len(), 1);
  assert_eq!(st.unsent.as_ref().unwrap().1, "first");
  assert_eq!(st.queue[0].text, "second");
  idle(&mut st);
  assert_eq!(st.queue.len(), 1);
  // Simulate the first paste being consumed and its turn ending.
  st.draft_lines = None;
  st.unsent = None;
  finish_turn(&mut st, None, None, false);
  idle(&mut st);
  assert!(st.queue.is_empty());
  assert_eq!(st.unsent.as_ref().unwrap().1, "second");
  drop(st);
  all().remove(&r.key);
}

#[test]
fn a_send_racing_the_busy_event_waits_but_explicit_steer_still_works() {
  let r = Run::new("queue-busy");
  all().insert(r.key.clone(), r.sess.clone());
  r.prompt("current");
  lock(&r.sess).ready = true;
  send(&r.key, "later".into(), vec![]);
  {
    let st = lock(&r.sess);
    assert!(st.unsent.is_none());
    assert_eq!(st.queue[0].text, "later");
  }
  steer(&r.key, "now".into(), vec![]);
  let st = lock(&r.sess);
  assert_eq!(st.unsent.as_ref().unwrap().1, "now");
  assert_eq!(st.queue.len(), 1);
  assert_eq!(st.queue[0].text, "later");
  drop(st);
  all().remove(&r.key);
}

#[test]
fn codex_bordered_startup_drains_only_after_the_box_is_free() {
  let r = Run::new("codex-startup");
  all().insert(r.key.clone(), r.sess.clone());
  send(&r.key, "first".into(), vec![]);
  let mut st = lock(&r.sess);
  st.codex = Some(codex::Translator::default());
  let rule = "─".repeat(220);
  let screen = |prompt: &str| format!("  Local  ⌃x b cycle\n{rule}\n› {prompt}\n{rule}\n  GPT-6.3-Astra medium · ~/w\n  ← for agents · ? for shortcuts   ⚠ 1 warning · f2 to view");
  pump_with_screen(&mut st, |_| Some("  >_ OpenAI Codex (v0.179.0)".into()));
  assert_eq!(st.queue.len(), 1);
  pump_with_screen(&mut st, |_| Some(screen("Ask Codex to do anything")));
  assert!(st.box_seen && st.busy && st.queue.is_empty());
  assert_eq!(st.unsent.as_ref().unwrap().1, "first");
  drop(st);
  all().remove(&r.key);
}
