// Local agent usage: today's Claude Code tokens and cost
// from the CLI's own session logs, and Codex's tokens and plan windows from
// its rollouts. Files only: no network, no keychain.
//
//   usage:today [configDir]   ~/.claude/projects/**/*.jsonl, today's usage
//                             lines, deduped by message id | request id,
//                             priced at API rates (or the line's costUSD)
//   usage:codex               ~/.codex/sessions/<today and yesterday>
//
// usage:limits (the plan windows from Anthropic's OAuth usage endpoint) still
// runs in Node: it reads Claude Code's token from the keychain.
//
// Numbers are summed as f64 in the same order as the Node module, so totals
// match it to the last digit. Days are local days, as JS Date's.

use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

// ---- JS Date, the parts used here ---------------------------------------------------------

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
  let y = if m <= 2 { y - 1 } else { y };
  let era = if y >= 0 { y } else { y - 399 } / 400;
  let yoe = y - era * 400;
  let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
  let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
  era * 146097 + doe - 719468
}

fn civil_from_days(z: i64) -> (i64, i64, i64) {
  let z = z + 719468;
  let era = if z >= 0 { z } else { z - 146096 } / 146097;
  let doe = z - era * 146097;
  let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
  let y = yoe + era * 400;
  let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
  let mp = (5 * doy + 2) / 153;
  let d = doy - (153 * mp + 2) / 5 + 1;
  let m = if mp < 10 { mp + 3 } else { mp - 9 };
  (if m <= 2 { y + 1 } else { y }, m, d)
}

/// Date.parse for the ISO forms the logs use. Date-only and Z/offset forms
/// are UTC; a date-time without an offset is local time (as in JS). NaN when
/// it is not one of those.
pub fn parse_iso(s: &str) -> f64 {
  let b = s.as_bytes();
  let num = |i: usize, n: usize| -> Option<i64> {
    let t = s.get(i..i + n)?;
    t.bytes().all(|c| c.is_ascii_digit()).then(|| t.parse().ok()).flatten()
  };
  let (Some(y), Some(mo), Some(d)) = (num(0, 4), num(5, 2), num(8, 2)) else { return f64::NAN };
  if b.get(4) != Some(&b'-') || b.get(7) != Some(&b'-') || !(1..=12).contains(&mo) || !(1..=31).contains(&d) {
    return f64::NAN;
  }
  let day = days_from_civil(y, mo, d) as f64 * 86_400_000.0;
  if b.len() == 10 {
    return day;
  }
  if b.get(10) != Some(&b'T') {
    return f64::NAN;
  }
  let (Some(h), Some(mi)) = (num(11, 2), num(14, 2)) else { return f64::NAN };
  if b.get(13) != Some(&b':') || h > 24 || mi > 59 {
    return f64::NAN;
  }
  let mut i = 16;
  let mut sec = 0i64;
  let mut ms = 0f64;
  if b.get(i) == Some(&b':') {
    let Some(sv) = num(i + 1, 2) else { return f64::NAN };
    if sv > 59 {
      return f64::NAN;
    }
    sec = sv;
    i += 3;
    if b.get(i) == Some(&b'.') {
      let start = i + 1;
      let mut j = start;
      while b.get(j).is_some_and(u8::is_ascii_digit) {
        j += 1;
      }
      if j == start {
        return f64::NAN;
      }
      // JS keeps milliseconds (the first three digits)
      let frac = &s[start..j.min(start + 3)];
      ms = frac.parse::<f64>().unwrap_or(0.0) * 10f64.powi(3 - frac.len() as i32);
      i = j;
    }
  }
  let clock = ((h * 60 + mi) * 60 + sec) as f64 * 1000.0 + ms;
  match &s[i..] {
    "" => {
      // local time
      let mut tm: libc::tm = unsafe { std::mem::zeroed() };
      tm.tm_year = (y - 1900) as i32;
      tm.tm_mon = (mo - 1) as i32;
      tm.tm_mday = d as i32;
      tm.tm_hour = h as i32;
      tm.tm_min = mi as i32;
      tm.tm_sec = sec as i32;
      tm.tm_isdst = -1;
      let t = unsafe { libc::mktime(&mut tm) };
      t as f64 * 1000.0 + ms
    }
    "Z" => day + clock,
    off => {
      let ob = off.as_bytes();
      let sign = match ob.first() {
        Some(b'+') => 1.0,
        Some(b'-') => -1.0,
        _ => return f64::NAN,
      };
      let (oh, om) = match (off.get(1..3).and_then(|x| x.parse::<i64>().ok()), off.get(3..)) {
        (Some(oh), Some(rest)) => {
          let rest = rest.strip_prefix(':').unwrap_or(rest);
          match rest.parse::<i64>() {
            Ok(om) if rest.len() == 2 => (oh, om),
            _ => return f64::NAN,
          }
        }
        _ => return f64::NAN,
      };
      day + clock - sign * ((oh * 60 + om) as f64) * 60_000.0
    }
  }
}

fn local_ymd(ms: f64) -> (i64, i64, i64) {
  let t = (ms / 1000.0).floor() as libc::time_t;
  let mut tm: libc::tm = unsafe { std::mem::zeroed() };
  unsafe { libc::localtime_r(&t, &mut tm) };
  (tm.tm_year as i64 + 1900, tm.tm_mon as i64 + 1, tm.tm_mday as i64)
}

fn day_key(ms: f64) -> String {
  let (y, m, d) = local_ymd(ms);
  format!("{y}-{m:02}-{d:02}")
}

fn today_key() -> String {
  day_key(crate::services::util::now_ms())
}

fn local_day_key(iso: &str) -> String {
  let t = parse_iso(iso);
  if t.is_nan() {
    String::new()
  } else {
    day_key(t)
  }
}

/// Date.prototype.toISOString
fn iso(ms: f64) -> String {
  let ms = ms.trunc() as i64;
  let days = ms.div_euclid(86_400_000);
  let rem = ms.rem_euclid(86_400_000);
  let (y, m, d) = civil_from_days(days);
  format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{:03}Z", rem / 3_600_000, rem / 60_000 % 60, rem / 1000 % 60, rem % 1000)
}

/// A JS number as JSON (integers without ".0").
fn jsnum(f: f64) -> Value {
  if f.fract() == 0.0 && f.abs() < 9.0e15 {
    json!(f as i64)
  } else {
    json!(f)
  }
}

/// `v ?? 0` for a JSON number field.
fn n0(o: Option<&Value>, k: &str) -> f64 {
  o.and_then(|o| o.get(k)).and_then(Value::as_f64).unwrap_or(0.0)
}

// ---- files ---------------------------------------------------------------------------------

fn walk_jsonl(dir: &Path, out: &mut Vec<PathBuf>, cap: usize) {
  if out.len() >= cap {
    return;
  }
  let Ok(entries) = crate::services::fsx::read_dir_sorted(dir) else { return };
  for e in entries {
    if out.len() >= cap {
      return;
    }
    let full = dir.join(e.file_name());
    let Ok(ft) = e.file_type() else { continue };
    if ft.is_dir() {
      walk_jsonl(&full, out, cap);
    } else if ft.is_file() && e.file_name().to_string_lossy().ends_with(".jsonl") {
      out.push(full);
    }
  }
}

fn home() -> PathBuf {
  PathBuf::from(std::env::var("HOME").unwrap_or_default())
}

fn claude_roots(config_dir: Option<&str>) -> Vec<PathBuf> {
  if let Some(d) = config_dir {
    return vec![Path::new(d).join("projects")];
  }
  let mut roots = Vec::new();
  if let Ok(cfg) = std::env::var("CLAUDE_CONFIG_DIR") {
    if !cfg.is_empty() {
      roots.extend(cfg.split(',').map(|d| Path::new(d.trim()).join("projects")));
    }
  }
  if let Ok(x) = std::env::var("XDG_CONFIG_HOME") {
    if !x.is_empty() {
      roots.push(Path::new(&x).join("claude").join("projects"));
    }
  }
  roots.push(home().join(".claude").join("projects"));
  let mut seen = Vec::new();
  roots.retain(|r| {
    if seen.contains(r) {
      false
    } else {
      seen.push(r.clone());
      true
    }
  });
  roots
}

// ---- usage:today ---------------------------------------------------------------------------

#[derive(Clone)]
struct Entry {
  key: String,
  model: String,
  input: f64,
  output: f64,
  cache_write: f64,
  cache_read: f64,
  cost: f64,
}

fn rate(model: &str) -> (f64, f64, f64, f64) {
  let m = model.to_lowercase();
  if m.contains("opus") {
    (15.0, 75.0, 18.75, 1.5)
  } else if m.contains("haiku") {
    (0.8, 4.0, 1.0, 0.08)
  } else {
    (3.0, 15.0, 3.75, 0.3)
  }
}

fn entry_of(line: &str, today: &str) -> Option<Entry> {
  if !line.contains("\"usage\"") {
    return None;
  }
  let obj: Value = serde_json::from_str(line).ok()?;
  let ts = obj.get("timestamp").and_then(Value::as_str).unwrap_or("");
  if local_day_key(ts) != today {
    return None;
  }
  let msg = obj.get("message");
  let usage = msg.and_then(|m| m.get("usage")).filter(|u| !u.is_null())?;
  let id = msg.and_then(|m| m.get("id")).and_then(Value::as_str).unwrap_or("");
  let req = obj.get("requestId").and_then(Value::as_str).unwrap_or("");
  let model = msg.and_then(|m| m.get("model")).and_then(Value::as_str).unwrap_or("claude").to_string();
  let cc = usage.get("cache_creation").filter(|c| c.is_object());
  let ccit = n0(Some(usage), "cache_creation_input_tokens");
  let cache_write = if ccit != 0.0 && !ccit.is_nan() {
    ccit
  } else if cc.is_some() {
    n0(cc, "ephemeral_5m_input_tokens") + n0(cc, "ephemeral_1h_input_tokens")
  } else {
    0.0
  };
  let input = n0(Some(usage), "input_tokens");
  let output = n0(Some(usage), "output_tokens");
  let cache_read = n0(Some(usage), "cache_read_input_tokens");
  let (ri, ro, rcw, rcr) = rate(&model);
  let cost = match obj.get("costUSD").filter(|v| !v.is_null()) {
    Some(c) => c.as_f64().unwrap_or(f64::NAN),
    None => (input * ri + output * ro + cache_write * rcw + cache_read * rcr) / 1e6,
  };
  let key = if id.is_empty() { String::new() } else { format!("{id}|{req}") };
  Some(Entry { key, model, input, output, cache_write, cache_read, cost })
}

struct FileCache {
  size: u64,
  mtime: f64,
  offset: u64,
  entries: Vec<Entry>,
}

static FILES: OnceLock<Mutex<(String, HashMap<PathBuf, FileCache>)>> = OnceLock::new();

/// readLinesFrom: complete lines from `start`; the offset past the last one.
/// Streamed in 64KB reads (as Node's createReadStream): today's transcripts
/// can be hundreds of MB, and only one line is ever held at a time.
fn read_lines_from(file: &Path, start: u64, mut on_line: impl FnMut(&str)) -> std::io::Result<u64> {
  let mut f = std::fs::File::open(file)?;
  f.seek(SeekFrom::Start(start))?;
  let mut buf = vec![0u8; 64 * 1024];
  let mut carry: Vec<u8> = Vec::new();
  let mut base = start; // file offset of buf[0]
  let mut offset = start; // just past the last complete line
  loop {
    let n = f.read(&mut buf)?;
    if n == 0 {
      return Ok(offset);
    }
    let mut from = 0;
    while let Some(nl) = buf[from..n].iter().position(|&b| b == b'\n') {
      let end = from + nl;
      if carry.is_empty() {
        on_line(&String::from_utf8_lossy(&buf[from..end]));
      } else {
        carry.extend_from_slice(&buf[from..end]);
        on_line(&String::from_utf8_lossy(&carry));
        carry = Vec::new();
      }
      offset = base + end as u64 + 1;
      from = end + 1;
    }
    carry.extend_from_slice(&buf[from..n]);
    base += n as u64;
  }
}

fn todays_entries(cache: &mut HashMap<PathBuf, FileCache>, file: &Path, size: u64, mtime: f64, today: &str) -> std::io::Result<Vec<Entry>> {
  if let Some(h) = cache.get(file) {
    if h.size == size && h.mtime == mtime {
      return Ok(h.entries.clone());
    }
  }
  let hit = cache.get(file);
  let resume = hit.is_some_and(|h| size >= h.size && size >= h.offset);
  let mut entries = if resume { hit.unwrap().entries.clone() } else { Vec::new() };
  let start = if resume { hit.unwrap().offset } else { 0 };
  let offset = read_lines_from(file, start, |l| {
    if let Some(e) = entry_of(l, today) {
      entries.push(e);
    }
  })?;
  cache.insert(file.to_path_buf(), FileCache { size, mtime, offset, entries: entries.clone() });
  Ok(entries)
}

pub fn usage_today(config_dir: Option<&str>) -> Value {
  let today = today_key();
  let mut g = FILES.get_or_init(Default::default).lock().unwrap();
  let (day, cache) = &mut *g;
  if *day != today {
    cache.clear();
    *day = today.clone();
  }
  let mut files = Vec::new();
  for r in claude_roots(config_dir) {
    walk_jsonl(&r, &mut files, 4000);
  }
  let mut seen = std::collections::HashSet::new();
  let mut by_model: Vec<(String, [f64; 5])> = Vec::new();
  let cutoff = crate::services::util::now_ms() - 36.0 * 3600.0 * 1000.0;
  for file in &files {
    let Ok(meta) = std::fs::metadata(file) else { continue };
    let mtime = crate::services::util::mtime_ms(&meta);
    if mtime < cutoff {
      continue;
    }
    let Ok(entries) = todays_entries(cache, file, meta.len(), mtime, &today) else { continue };
    for e in entries {
      if !e.key.is_empty() && !seen.insert(e.key.clone()) {
        continue;
      }
      let i = match by_model.iter().position(|(m, _)| *m == e.model) {
        Some(i) => i,
        None => {
          by_model.push((e.model.clone(), [0.0; 5]));
          by_model.len() - 1
        }
      };
      let m = &mut by_model[i].1;
      m[0] += e.input;
      m[1] += e.output;
      m[2] += e.cache_write;
      m[3] += e.cache_read;
      m[4] += e.cost;
    }
  }
  // sort by cost, descending (stable, as Array.prototype.sort)
  by_model.sort_by(|a, b| {
    let d = b.1[4] - a.1[4];
    if d > 0.0 {
      std::cmp::Ordering::Greater
    } else if d < 0.0 {
      std::cmp::Ordering::Less
    } else {
      std::cmp::Ordering::Equal
    }
  });
  let total_cost = by_model.iter().fold(0.0, |s, (_, m)| s + m[4]);
  let total_tokens = by_model.iter().fold(0.0, |s, (_, m)| s + m[0] + m[1] + m[2] + m[3]);
  let per_model: Vec<Value> = by_model
    .iter()
    .map(|(model, m)| {
      json!({ "model": model, "input": jsnum(m[0]), "output": jsnum(m[1]), "cacheWrite": jsnum(m[2]), "cacheRead": jsnum(m[3]), "cost": jsnum(m[4]) })
    })
    .collect();
  json!({ "totalCost": jsnum(total_cost), "totalTokens": jsnum(total_tokens), "perModel": per_model })
}

// ---- usage:codex ---------------------------------------------------------------------------
//
// Codex writes its plan windows into the session log with every token_count.
// MEASURED (codex-cli 0.172, 2026-12-08): `rate_limits.primary` is the one
// window the plan has (window_minutes 10080, a week) and `secondary` is null;
// older builds sent primary = 5 hours and secondary = the week. So a window is
// told by its LENGTH, never by its slot.

const DAY_MS: f64 = 24.0 * 3600.0 * 1000.0;
/// A log written to this recently is read for today's tokens, wherever it
/// sits: a session resumed today keeps writing to the file of the day it
/// began, which can be months back. (Two days, so yesterday's sessions that
/// ran past midnight are in.)
const CODEX_RECENT_MS: f64 = 2.0 * DAY_MS;
/// Older logs read, newest first, for the plan windows when the recent ones
/// have none (Codex not used for a while): the windows are still the plan's.
const CODEX_OLDER_FILES: usize = 40;
/// Session logs looked at (a stat each), newest folders first.
const CODEX_FILES_MAX: usize = 20_000;

/// One plan window as the page draws it. A window whose reset time has passed
/// is a fresh one: nothing of it is used, whatever the log last said.
fn window(o: Option<&Value>, now: f64) -> Value {
  let Some(w) = o.filter(|w| w.is_object()) else { return Value::Null };
  let Some(used) = w.get("used_percent").and_then(Value::as_f64) else { return Value::Null };
  let resets = w.get("resets_at").and_then(Value::as_f64).filter(|r| *r != 0.0 && !r.is_nan());
  match resets {
    Some(r) if r * 1000.0 <= now => json!({ "usedPct": 0, "resetsAt": null }),
    _ => json!({ "usedPct": jsnum(used), "resetsAt": resets.map(|r| Value::String(iso(r * 1000.0))).unwrap_or(Value::Null) }),
  }
}

/// One token_count line of a session log: when, the tokens of that request
/// (all of them, and the cached part), and the plan windows it carried.
struct TokenLine {
  ts: String,
  total: f64,
  cached: f64,
  limits: Option<Value>,
}

fn token_line(line: &str) -> Option<TokenLine> {
  let obj = serde_json::from_str::<Value>(line).ok()?;
  let payload = obj.get("payload")?;
  if payload.get("type").and_then(Value::as_str) != Some("token_count") {
    return None;
  }
  let last = payload.get("info").and_then(|i| i.get("last_token_usage")).filter(|v| !v.is_null());
  Some(TokenLine {
    ts: obj.get("timestamp").and_then(Value::as_str).unwrap_or("").to_string(),
    total: n0(last, "input_tokens") + n0(last, "output_tokens") + n0(last, "reasoning_output_tokens") + n0(last, "cache_write_input_tokens"),
    // Codex's input_tokens includes the cached part.
    cached: n0(last, "cached_input_tokens").min(n0(last, "input_tokens")),
    limits: payload.get("rate_limits").filter(|v| v.is_object()).cloned(),
  })
}

/// What the logs said, folded line by line.
#[derive(Default)]
struct CodexScan {
  total: f64,
  /// The part of `total` that was cached input, so the pet can weigh it like
  /// a Claude cache read.
  cached: f64,
  /// When the newest plan windows seen were written, and what they were.
  newest: f64,
  session: Value,
  session_minutes: Value,
  weekly: Value,
  weekly_minutes: Value,
  seen_limits: bool,
}

impl CodexScan {
  fn tokens(&mut self, ts: &str, total: f64, cached: f64, today: &str) {
    if local_day_key(ts) == today {
      self.total += total;
      self.cached += cached;
    }
  }

  /// The plan windows of one line, if they are the newest seen. A line whose
  /// rate_limits holds no window ({} or both slots null) says nothing: it
  /// must not wipe the windows a line before it gave.
  fn limits(&mut self, at: f64, rl: &Value, now: f64) {
    if self.seen_limits && at < self.newest {
      return;
    }
    let (mut session, mut session_minutes, mut weekly, mut weekly_minutes) = (Value::Null, Value::Null, Value::Null, Value::Null);
    for (slot, long_by_default) in [("primary", false), ("secondary", true)] {
      let raw = rl.get(slot);
      let w = window(raw, now);
      if w.is_null() {
        continue;
      }
      let minutes = raw.and_then(|p| p.get("window_minutes")).and_then(Value::as_f64);
      // Up to a day is the short window; with no length given, the slot's
      // old meaning stands.
      let long = minutes.map(|m| m > 1440.0).unwrap_or(long_by_default);
      let len = minutes.map(jsnum).unwrap_or(Value::Null);
      if long && weekly.is_null() {
        (weekly, weekly_minutes) = (w, len);
      } else if !long && session.is_null() {
        (session, session_minutes) = (w, len);
      }
    }
    if session.is_null() && weekly.is_null() {
      return;
    }
    self.seen_limits = true;
    self.newest = at;
    (self.session, self.session_minutes, self.weekly, self.weekly_minutes) = (session, session_minutes, weekly, weekly_minutes);
  }

  /// One token_count line (the tests' way in; files go through the cache).
  #[cfg(test)]
  fn line(&mut self, line: &str, today: &str, now: f64) {
    let Some(t) = token_line(line) else { return };
    self.tokens(&t.ts, t.total, t.cached, today);
    if let Some(rl) = &t.limits {
      self.limits(at_ms(&t.ts), rl, now);
    }
  }

  fn file(&mut self, f: &CodexFile, today: &str, now: f64) {
    for (ts, total, cached) in &f.tokens {
      self.tokens(ts, *total, *cached, today);
    }
    if let Some((at, rl)) = &f.limits {
      self.limits(*at, rl, now);
    }
  }
}

fn at_ms(ts: &str) -> f64 {
  let at = parse_iso(ts);
  if at.is_nan() { 0.0 } else { at }
}

/// What has been read of one session log: read on from `offset` the next
/// time (a long session's file runs to hundreds of MB and only grows; it was
/// read whole every minute).
#[derive(Default)]
struct CodexFile {
  offset: u64,
  /// Recent requests only (when, tokens, cached): the day's total is all
  /// they are for.
  tokens: Vec<(String, f64, f64)>,
  /// The newest plan windows in the file, raw, and when they were written.
  limits: Option<(f64, Value)>,
}

impl CodexFile {
  fn take(&mut self, line: &str, now: f64) {
    if !line.contains("token_count") {
      return;
    }
    let Some(t) = token_line(line) else { return };
    let at = at_ms(&t.ts);
    if at >= now - CODEX_RECENT_MS {
      self.tokens.push((t.ts, t.total, t.cached));
    }
    if let Some(rl) = t.limits {
      if self.limits.as_ref().is_none_or(|(was, _)| at >= *was) {
        self.limits = Some((at, rl));
      }
    }
  }

  /// Read what the file gained. A file that shrank is another file.
  fn refresh(&mut self, file: &Path, now: f64) {
    let size = std::fs::metadata(file).map(|m| m.len()).unwrap_or(0);
    if size < self.offset {
      *self = CodexFile::default();
    }
    if size == self.offset {
      return;
    }
    let mut lines = Vec::new();
    if let Ok(end) = read_lines_from(file, self.offset, |l| {
      if l.contains("token_count") {
        lines.push(l.to_string())
      }
    }) {
      self.offset = end;
    }
    for l in &lines {
      self.take(l, now);
    }
    self.tokens.retain(|(ts, _, _)| at_ms(ts) >= now - CODEX_RECENT_MS);
  }
}

static CODEX_FILES: OnceLock<Mutex<HashMap<PathBuf, CodexFile>>> = OnceLock::new();

fn mtime_ms(file: &Path) -> f64 {
  std::fs::metadata(file)
    .and_then(|m| m.modified())
    .ok()
    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
    .map(|d| d.as_millis() as f64)
    .unwrap_or(0.0)
}

/// Session logs, newest day folders first (walk_jsonl goes oldest first, and
/// its cap would then cut the days that matter).
fn codex_logs(root: &Path) -> Vec<PathBuf> {
  fn dirs_desc(dir: &Path) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = std::fs::read_dir(dir).map(|rd| rd.flatten().filter(|e| e.file_type().is_ok_and(|t| t.is_dir())).map(|e| e.path()).collect()).unwrap_or_default();
    v.sort();
    v.reverse();
    v
  }
  let mut out = Vec::new();
  for y in dirs_desc(root) {
    for m in dirs_desc(&y) {
      for d in dirs_desc(&m) {
        walk_jsonl(&d, &mut out, CODEX_FILES_MAX);
        if out.len() >= CODEX_FILES_MAX {
          return out;
        }
      }
    }
  }
  out
}

/// The models Codex offers this account, in its own order, from the list it
/// keeps (~/.codex/models_cache.json, refreshed by the CLI): the ones its
/// picker shows. Empty when there is no list yet.
fn codex_models(cache: &str) -> Vec<Value> {
  let Ok(v) = serde_json::from_str::<Value>(cache) else { return Vec::new() };
  let mut list: Vec<&Value> = v.get("models").and_then(Value::as_array).into_iter().flatten().filter(|m| m.get("visibility").and_then(Value::as_str) == Some("list")).collect();
  list.sort_by(|a, b| n0(Some(a), "priority").total_cmp(&n0(Some(b), "priority")));
  list
    .into_iter()
    .filter_map(|m| {
      let slug = m.get("slug").and_then(Value::as_str).filter(|s| !s.is_empty())?;
      Some(json!({ "value": slug, "label": m.get("display_name").and_then(Value::as_str).unwrap_or(slug) }))
    })
    .collect()
}

pub fn usage_codex() -> Value {
  let mut out = json!({ "installed": false, "totalTokens": 0, "cachedTokens": 0, "session": null, "sessionWindowMinutes": null, "weekly": null, "weeklyWindowMinutes": null, "models": [] });
  if std::fs::metadata(home().join(".codex")).is_err() {
    return out;
  }
  out["installed"] = json!(true);
  out["models"] = Value::Array(std::fs::read_to_string(home().join(".codex").join("models_cache.json")).map(|c| codex_models(&c)).unwrap_or_default());
  let today = today_key();
  let now = crate::services::util::now_ms();
  // By when a log was last written to, not by the day in its path: a
  // session resumed today appends to the file of the day it began.
  let mut recent = Vec::new();
  let mut older: Vec<(f64, PathBuf)> = Vec::new();
  for f in codex_logs(&home().join(".codex").join("sessions")) {
    let at = mtime_ms(&f);
    if at >= now - CODEX_RECENT_MS {
      recent.push(f);
    } else {
      older.push((at, f));
    }
  }
  let mut cache = CODEX_FILES.get_or_init(Default::default).lock().unwrap_or_else(|e| e.into_inner());
  let mut scan = CodexScan::default();
  for f in &recent {
    let entry = cache.entry(f.clone()).or_default();
    entry.refresh(f, now);
    scan.file(entry, &today, now);
  }
  // Codex not used for a couple of days: the plan windows are in the last
  // log that has any. Without this the account dropped off the readout.
  older.sort_by(|a, b| b.0.total_cmp(&a.0));
  older.truncate(CODEX_OLDER_FILES);
  if !scan.seen_limits {
    for (_, f) in &older {
      let entry = cache.entry(f.clone()).or_default();
      entry.refresh(f, now);
      scan.file(entry, &today, now);
      if scan.seen_limits {
        break;
      }
    }
  }
  // Nothing is kept for a log that is no longer looked at.
  cache.retain(|p, _| recent.contains(p) || older.iter().any(|(_, o)| o == p));
  drop(cache);
  out["totalTokens"] = jsnum(scan.total);
  out["cachedTokens"] = jsnum(scan.cached);
  out["session"] = scan.session;
  out["sessionWindowMinutes"] = scan.session_minutes;
  out["weekly"] = scan.weekly;
  out["weeklyWindowMinutes"] = scan.weekly_minutes;
  out
}

#[cfg(test)]
mod codex_tests {
  use super::*;

  const NOW: f64 = 1_797_000_000_000.0;

  fn line(ts: &str, rate_limits: &str) -> String {
    format!(
      r#"{{"timestamp":"{ts}","type":"event_msg","payload":{{"type":"token_count","info":{{"last_token_usage":{{"input_tokens":100,"cached_input_tokens":60,"output_tokens":10,"reasoning_output_tokens":0}}}},"rate_limits":{rate_limits}}}}}"#
    )
  }

  // As codex-cli 0.172 wrote it on 2026-12-08: one window, a week long, in
  // the primary slot.
  #[test]
  fn a_week_in_the_primary_slot_is_the_weekly_window() {
    let mut s = CodexScan::default();
    s.line(&line("2026-12-08T04:47:29.139Z", r#"{"primary":{"used_percent":12.0,"window_minutes":10080,"resets_at":1797308514},"secondary":null}"#), "x", NOW);
    assert!(s.session.is_null());
    assert_eq!(s.weekly["usedPct"], json!(12));
    assert_eq!(s.weekly_minutes, json!(10080));
    assert!(s.weekly["resetsAt"].is_string());
  }

  // The older shape: five hours first, the week second.
  #[test]
  fn five_hours_and_a_week_are_told_apart_by_length() {
    let mut s = CodexScan::default();
    s.line(&line("2026-12-08T04:47:29.139Z", r#"{"primary":{"used_percent":40.0,"window_minutes":300,"resets_at":1797010000},"secondary":{"used_percent":7.0,"window_minutes":10080,"resets_at":1797308514}}"#), "x", NOW);
    assert_eq!(s.session["usedPct"], json!(40));
    assert_eq!(s.weekly["usedPct"], json!(7));
  }

  #[test]
  fn a_window_past_its_reset_is_unused() {
    let mut s = CodexScan::default();
    s.line(&line("2026-12-01T04:47:29.139Z", r#"{"primary":{"used_percent":93.0,"window_minutes":10080,"resets_at":1796000000},"secondary":null}"#), "x", NOW);
    assert_eq!(s.weekly, json!({ "usedPct": 0, "resetsAt": null }));
  }

  #[test]
  fn the_newest_line_wins_whatever_the_order() {
    let mut s = CodexScan::default();
    let rl = |n: u32| format!(r#"{{"primary":{{"used_percent":{n}.0,"window_minutes":10080,"resets_at":1797308514}}}}"#);
    s.line(&line("2026-12-08T05:00:00.000Z", &rl(30)), "x", NOW);
    s.line(&line("2026-12-08T04:00:00.000Z", &rl(10)), "x", NOW);
    assert_eq!(s.weekly["usedPct"], json!(30));
    // A line without limits leaves them alone.
    s.line(&line("2026-12-08T06:00:00.000Z", "null"), "x", NOW);
    assert_eq!(s.weekly["usedPct"], json!(30));
  }

  // {} or both slots null (seen when the account's limits are not loaded
  // yet): the windows a line before it gave still stand.
  #[test]
  fn limits_that_hold_no_window_do_not_wipe_the_last_ones() {
    let mut s = CodexScan::default();
    s.line(&line("2026-12-08T04:00:00.000Z", r#"{"primary":{"used_percent":30.0,"window_minutes":1440,"resets_at":1797308514}}"#), "x", NOW);
    s.line(&line("2026-12-08T05:00:00.000Z", "{}"), "x", NOW);
    s.line(&line("2026-12-08T06:00:00.000Z", r#"{"primary":null,"secondary":null}"#), "x", NOW);
    assert_eq!(s.session["usedPct"], json!(30));
    // A day-long window is the short one, and says how long it is.
    assert_eq!(s.session_minutes, json!(1440));
    let mut empty = CodexScan::default();
    empty.line(&line("2026-12-08T05:00:00.000Z", "{}"), "x", NOW);
    assert!(!empty.seen_limits);
  }

  // A log is read on from where the last read stopped, and a session begun
  // long ago counts for today when it is written to today.
  #[test]
  fn a_log_is_read_incrementally() {
    let dir = std::env::temp_dir().join(format!("riven-codex-usage-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let file = dir.join("rollout-old.jsonl");
    let now = parse_iso("2026-12-08T06:00:00.000Z");
    let rl = r#"{"primary":{"used_percent":5.0,"window_minutes":10080,"resets_at":1797308514}}"#;
    std::fs::write(&file, format!("{}\n{}\n", line("2026-10-01T04:00:00.000Z", rl), line("2026-12-08T05:00:00.000Z", rl))).unwrap();
    let mut f = CodexFile::default();
    f.refresh(&file, now);
    // The October request is not today's business; the windows are the newest.
    assert_eq!(f.tokens.len(), 1);
    let first = f.offset;
    assert_eq!(first, std::fs::metadata(&file).unwrap().len());
    use std::io::Write;
    let mut a = std::fs::OpenOptions::new().append(true).open(&file).unwrap();
    writeln!(a, "{}", line("2026-12-08T05:30:00.000Z", r#"{"primary":{"used_percent":9.0,"window_minutes":10080,"resets_at":1797308514}}"#)).unwrap();
    f.refresh(&file, now);
    assert_eq!(f.tokens.len(), 2);
    assert!(f.offset > first);
    let mut s = CodexScan::default();
    s.file(&f, &local_day_key("2026-12-08T05:30:00.000Z"), now);
    assert_eq!((s.total, s.weekly["usedPct"].clone()), (220.0, json!(9)));
    let _ = std::fs::remove_dir_all(&dir);
  }

  #[test]
  fn models_are_the_ones_the_picker_lists_in_its_order() {
    let cache = r#"{"models":[{"slug":"b","display_name":"B","visibility":"list","priority":2},{"slug":"hidden","visibility":"hide","priority":0},{"slug":"a","display_name":"A","visibility":"list","priority":1}]}"#;
    assert_eq!(codex_models(cache), vec![json!({ "value": "a", "label": "A" }), json!({ "value": "b", "label": "B" })]);
    assert!(codex_models("not json").is_empty());
  }

  #[test]
  fn tokens_count_only_for_today() {
    let ts = "2026-12-08T04:47:29.139Z";
    let mut s = CodexScan::default();
    s.line(&line(ts, "null"), &local_day_key(ts), NOW);
    s.line(&line(ts, "null"), "1999-01-01", NOW);
    assert_eq!((s.total, s.cached), (110.0, 60.0));
  }
}
