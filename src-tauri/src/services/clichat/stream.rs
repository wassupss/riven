// The reply while it is being written, from the CLI's own MessageDisplay hook.
//
// The hook hands over the reply's source text (markdown, as the transcript
// will record it) a few lines at a time, with the id of the message it
// belongs to. That is the preview: the same text the transcript lands a
// moment later, so the page draws it out and swaps to the transcript's copy
// without a character changing.
//
// The pty's screen is NOT a second source for a CLI that sends this hook. The
// TUI draws markdown rendered (a heading without its #, a table as box
// drawing, code without its fence), so text read back from it never matches
// the hook's or the transcript's: mixed in, the preview showed a mangled
// reply, then typed the whole answer out again when the real one landed, and
// went quiet for every message after the first.
//
// Pure: the page-facing side is in mod.rs.

#[derive(Default)]
pub struct Stream {
  /// The message being written: its id and its text so far.
  cur: Option<(String, String)>,
  /// The last message whose transcript copy landed. A delta of it that
  /// arrives late is not a new reply.
  done: Option<String>,
  /// This CLI sends the hook at all (see `hooked`).
  seen: bool,
}

/// How much of two texts is compared to tell whether they are one message:
/// the transcript's copy can be cut short (transcript::MAX_TEXT) and the
/// hook's can still be a few lines behind.
const SAME_HEAD: usize = 400;

/// Whether a transcript text and a streamed one are the same message: one is
/// the beginning of the other.
pub fn same_message(landed: &str, streamed: &str) -> bool {
  let (a, b) = (landed.trim(), streamed.trim());
  if a.is_empty() || b.is_empty() {
    return false;
  }
  let n = a.chars().count().min(b.chars().count()).min(SAME_HEAD);
  a.chars().take(n).eq(b.chars().take(n))
}

impl Stream {
  /// A piece of a message. Returns the message's text so far when there is
  /// something to show for it.
  pub fn delta(&mut self, id: &str, index: u64, delta: &str) -> Option<&str> {
    self.seen = true;
    if self.done.as_deref() == Some(id) {
      return None;
    }
    match &mut self.cur {
      Some((cur, text)) if cur == id && index != 0 => text.push_str(delta),
      _ => self.cur = Some((id.to_string(), delta.to_string())),
    }
    self.text()
  }

  /// Text landed in the transcript. True when it is the message being
  /// streamed: that one is over, and what comes next is another message.
  pub fn landed<'a>(&mut self, texts: impl IntoIterator<Item = &'a str>) -> bool {
    let Some((id, text)) = &self.cur else { return false };
    if !texts.into_iter().any(|t| same_message(t, text)) {
      return false;
    }
    self.done = Some(id.clone());
    self.cur = None;
    true
  }

  /// Nothing is being written any more (a new turn, an interrupt, /clear).
  pub fn clear(&mut self) {
    self.cur = None;
  }

  pub fn text(&self) -> Option<&str> {
    self.cur.as_ref().map(|(_, t)| t.as_str()).filter(|t| !t.trim().is_empty())
  }

  /// The CLI sends MessageDisplay: the preview is its text and the screen is
  /// left alone. False for Codex, and for a Claude Code too old to have it.
  pub fn hooked(&self) -> bool {
    self.seen
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  // As 2.1.337 sent them in the live probe: a heading, then the list.
  #[test]
  fn a_message_grows_delta_by_delta() {
    let mut s = Stream::default();
    assert!(!s.hooked());
    assert_eq!(s.delta("m1", 0, "## Plan\n\n"), Some("## Plan\n\n"));
    assert_eq!(s.delta("m1", 1, "1. **Gather** the requirements.\n"), Some("## Plan\n\n1. **Gather** the requirements.\n"));
    assert!(s.hooked());
    // Nothing to show for a message that is only whitespace so far.
    let mut blank = Stream::default();
    assert_eq!(blank.delta("m", 0, "\n"), None);
  }

  // text -> tool -> text: the second message is a new preview, not a
  // continuation of the first (which is what silenced it before).
  #[test]
  fn the_next_message_of_a_turn_streams_too() {
    let mut s = Stream::default();
    s.delta("m1", 0, "I'm going to read both files.");
    assert!(s.landed(["I'm going to read both files."]));
    assert_eq!(s.text(), None);
    assert_eq!(s.delta("m2", 0, "Both reads are done."), Some("Both reads are done."));
    assert_eq!(s.delta("m2", 1, " Neither had content."), Some("Both reads are done. Neither had content."));
  }

  #[test]
  fn a_late_delta_of_a_landed_message_is_not_a_new_reply() {
    let mut s = Stream::default();
    s.delta("m1", 0, "done\n\n");
    // The transcript has the whole message before the hook's last piece.
    assert!(s.landed(["done\n\npineapple"]));
    assert_eq!(s.delta("m1", 1, "pineapple"), None);
    assert_eq!(s.text(), None);
  }

  #[test]
  fn text_of_another_message_does_not_end_the_stream() {
    let mut s = Stream::default();
    s.delta("m2", 0, "The second message, still being written");
    assert!(!s.landed(["An earlier message that landed late."]));
    assert_eq!(s.text(), Some("The second message, still being written"));
    // An interrupt keeps what was written: it lands as far as it got.
    assert!(s.landed(["The second message, still being written"]));
  }

  #[test]
  fn same_message_is_a_prefix_either_way() {
    assert!(same_message("# Rivers\n\nRivers are old.", "# Rivers\n\n"));
    assert!(same_message("# Rivers", "# Rivers\n\nRivers are old."));
    assert!(!same_message("Plan", "## Plan"));
    assert!(!same_message("", "x") && !same_message("x", "  "));
    // A transcript copy cut short with an ellipsis is still the message.
    let long = "가".repeat(600);
    assert!(same_message(&format!("{}…", "가".repeat(500)), &long));
  }

  #[test]
  fn a_new_turn_starts_clean() {
    let mut s = Stream::default();
    s.delta("m1", 0, "half a rep");
    s.clear();
    assert_eq!(s.text(), None);
    assert!(s.hooked());
    assert_eq!(s.delta("m2", 0, "ok"), Some("ok"));
  }
}
