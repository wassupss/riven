// Ghostty emits normalized SGR sequences for each run. Send only emphasis
// ranges within the extracted answer, never terminal escapes or other rows.
use serde::Serialize;

#[derive(Debug, Serialize, PartialEq)]
pub(super) struct Mark {
  start: usize,
  end: usize,
  bold: bool,
  color: Option<String>,
}

fn indexed(n: u8) -> String {
  let [r, g, b] = match n {
    0..=15 => return format!("ansi{n}"),
    16..=231 => {
      let v = n - 16;
      let level = |x| if x == 0 { 0 } else { 55 + 40 * x };
      [level(v / 36), level(v / 6 % 6), level(v % 6)]
    }
    _ => [8 + 10 * (n - 232); 3],
  };
  format!("#{r:02x}{g:02x}{b:02x}")
}

fn row(line: &str) -> (String, Vec<Mark>) {
  let mut plain = String::new();
  let mut marks = vec![];
  let mut bold = false;
  let mut color = None;
  let mut pos = 0;
  for (i, run) in line.split("\x1b[").enumerate() {
    let text = if i == 0 { run } else {
      let Some((sgr, rest)) = run.split_once('m') else { return Default::default() };
      let mut args = sgr.split(';').map(|v| v.parse::<u8>().ok());
      match (args.next().flatten(), args.next().flatten()) {
        (Some(0), _) => { bold = false; color = None; }
        (Some(1), _) => bold = true,
        (Some(22), _) => bold = false,
        (Some(39), _) => color = None,
        (Some(38), Some(5)) => color = args.next().flatten().map(indexed),
        (Some(38), Some(2)) => {
          if let (Some(Some(r)), Some(Some(g)), Some(Some(b))) = (args.next(), args.next(), args.next()) {
            color = Some(format!("#{r:02x}{g:02x}{b:02x}"));
          }
        }
        _ => {}
      }
      rest
    };
    let end = pos + text.encode_utf16().count();
    if (bold || color.is_some()) && !text.trim().is_empty() {
      marks.push(Mark { start: pos, end, bold, color: color.clone() });
    }
    plain.push_str(text);
    pos = end;
  }
  (plain, marks)
}

// Match backwards because a long answer may have scrolled off the top.
// Offsets are JS UTF-16 positions, independent of terminal cell widths.
pub(super) fn marks(text: &str, screen: &str) -> Vec<Mark> {
  let mut rows = screen.lines().rev().map(row);
  let mut end = text.encode_utf16().count();
  let mut out = vec![];
  for line in text.rsplit('\n') {
    let line_end = end;
    let start = end - line.encode_utf16().count();
    end = start.saturating_sub(1);
    if line.trim().is_empty() { continue; }
    let body = line.trim_start();
    let suffix = body.strip_prefix("- ").unwrap_or(body);
    let Some((raw, runs)) = rows.find(|(s, _)| s.trim_end().ends_with(suffix)) else { break };
    let skip = raw.trim_end().encode_utf16().count() - suffix.encode_utf16().count();
    let base = line_end - suffix.encode_utf16().count();
    for mark in runs.into_iter().rev() {
      if mark.end <= skip { continue; }
      out.push(Mark {
        start: base + mark.start.saturating_sub(skip),
        end: (base + mark.end - skip).min(line_end),
        ..mark
      });
      if out.len() == 512 { break; }
    }
    if out.len() == 512 { break; }
  }
  out.reverse();
  out
}

#[cfg(test)]
mod tests {
  use super::*;
  #[test]
  fn matches_only_reply_runs_in_utf16() {
    let screen = "\x1b[1msecret\x1b[0m\r\n• 😀 \x1b[1m한글\x1b[0m\r\n  • \x1b[38;2;10;100;255mtest\x1b[0m\r\n› prompt";
    assert_eq!(marks("😀 한글\n- test", screen), vec![
      Mark { start: 3, end: 5, bold: true, color: None },
      Mark { start: 8, end: 12, bold: false, color: Some("#0a64ff".into()) },
    ]);
    assert!(marks("different", screen).is_empty());
    assert_eq!(indexed(231), "#ffffff");
  }
}
