//! Parse once in WASM. A mounted page owns only the rows visible near the viewport.
#![cfg(any(test, target_arch = "wasm32"))]
pub mod graph;
mod lanes;
pub mod tree;

#[cfg(target_arch = "wasm32")]
mod icons;
#[cfg(test)]
mod tests;
#[cfg(target_arch = "wasm32")]
mod ui;
#[cfg(target_arch = "wasm32")]
mod view;

use serde::Serialize;
use std::ops::Range;

const NOTE: &str = "No newline at end of file";
const PREVIEW_SIZE: usize = 1_000_000;
const PREVIEW_LINES: usize = 12_000;
const LINE_LIMIT: usize = 8_000;

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Context,
    Added,
    Removed,
    Note,
}

struct Line {
    bytes: Range<usize>,
    kind: Kind,
    old: Option<u32>,
    new: Option<u32>,
    shortened: bool,
}

struct Hunk {
    file: Option<usize>,
    header: String,
    lines: Vec<Line>,
    pairs: Vec<(Option<usize>, Option<usize>)>,
}

impl Hunk {
    fn text<'a>(&self, index: Option<usize>, source: &'a str) -> &'a str {
        match index.map(|i| &self.lines[i]) {
            Some(line) if line.kind == Kind::Note => NOTE,
            Some(line) => &source[line.bytes.clone()],
            None => "",
        }
    }

    fn align(&mut self) {
        let mut removed = Vec::new();
        let mut added = Vec::new();
        for (i, line) in self.lines.iter().enumerate() {
            match line.kind {
                Kind::Removed => removed.push(i),
                Kind::Added => added.push(i),
                _ => {
                    Self::flush_pairs(&mut self.pairs, &removed, &added);
                    removed.clear();
                    added.clear();
                    self.pairs.push((Some(i), Some(i)));
                }
            }
        }
        Self::flush_pairs(&mut self.pairs, &removed, &added);
    }

    fn flush_pairs(
        pairs: &mut Vec<(Option<usize>, Option<usize>)>,
        removed: &[usize],
        added: &[usize],
    ) {
        pairs.extend(
            (0..removed.len().max(added.len()))
                .map(|i| (removed.get(i).copied(), added.get(i).copied())),
        );
    }
}

#[derive(Default)]
struct Document {
    source: String,
    files: Vec<String>,
    hunks: Vec<Hunk>,
    metadata: Vec<String>,
    add: usize,
    del: usize,
    truncated: bool,
}

// Match the preview limits used by the UI, without cutting a UTF-8 character.
fn prefix(s: &str, limit: usize) -> &str {
    if s.len() <= limit {
        return s;
    }
    let mut left = limit;
    for (i, c) in s.char_indices() {
        let Some(next) = left.checked_sub(c.len_utf16()) else {
            return &s[..i];
        };
        left = next;
    }
    s
}

fn header(s: &str) -> Option<(u32, u32)> {
    fn start(range: &str) -> Option<u32> {
        let mut parts = range.split(',');
        let n = parts.next()?;
        if n.starts_with('+') {
            return None;
        }
        if let Some(len) = parts.next()
            && (len.is_empty()
                || !len.bytes().all(|c| c.is_ascii_digit())
                || parts.next().is_some())
        {
            return None;
        }
        n.parse().ok()
    }
    let (a, rest) = s.strip_prefix("@@ -")?.split_once(" +")?;
    let (b, suffix) = rest.split_once(" @@")?;
    if !suffix.is_empty() && !suffix.starts_with(' ') {
        return None;
    }
    Some((start(a)?, start(b)?))
}

impl Document {
    fn parse(source: String, full: bool) -> Self {
        let mut doc = Self::default();
        let input = if full {
            &source
        } else {
            prefix(&source, PREVIEW_SIZE)
        };
        doc.truncated = input.len() < source.len();
        let (mut old, mut new) = (0u32, 0u32);
        let mut active = false;
        let mut offset = 0;
        for (i, raw) in input.split('\n').enumerate() {
            if !full && i == PREVIEW_LINES {
                doc.truncated = true;
                break;
            }
            let start = offset;
            offset += raw.len() + 1;
            if raw.starts_with("diff --git ") {
                active = false;
                doc.files.push(prefix(raw, LINE_LIMIT).to_owned());
            }
            if let Some(bounds) = header(raw) {
                (old, new) = bounds;
                doc.hunks.push(Hunk {
                    file: doc.files.len().checked_sub(1),
                    header: prefix(raw, LINE_LIMIT).to_owned(),
                    lines: Vec::new(),
                    pairs: Vec::new(),
                });
                active = true;
                continue;
            }
            if !active {
                if !raw.is_empty() && doc.hunks.is_empty() {
                    doc.metadata.push(prefix(raw, LINE_LIMIT).to_owned());
                }
                continue;
            }
            let kind = match raw.as_bytes().first() {
                Some(b'+') => {
                    doc.add += 1;
                    Kind::Added
                }
                Some(b'-') => {
                    doc.del += 1;
                    Kind::Removed
                }
                Some(b' ') => Kind::Context,
                Some(b'\\') => Kind::Note,
                _ => continue,
            };
            let old_line = matches!(kind, Kind::Context | Kind::Removed).then_some(old);
            let new_line = matches!(kind, Kind::Context | Kind::Added).then_some(new);
            old = old.saturating_add(u32::from(old_line.is_some()));
            new = new.saturating_add(u32::from(new_line.is_some()));
            let length = if full {
                raw.len()
            } else {
                prefix(raw, LINE_LIMIT).len()
            };
            let shortened = length != raw.len();
            doc.truncated |= shortened;
            doc.hunks.last_mut().unwrap().lines.push(Line {
                bytes: start + 1..start + length,
                kind,
                old: old_line,
                new: new_line,
                shortened,
            });
        }
        doc.source = source;
        for hunk in &mut doc.hunks {
            hunk.align();
        }
        doc
    }

    fn summary(&self) -> String {
        #[derive(Serialize)]
        struct Summary<'a> {
            header: &'a str,
            file: Option<usize>,
            unified: usize,
            split: usize,
        }
        let hunks = self
            .hunks
            .iter()
            .map(|h| Summary {
                header: &h.header,
                file: h.file,
                unified: h.lines.len(),
                split: h.pairs.len(),
            })
            .collect::<Vec<_>>();
        serde_json::json!({
            "hunks": hunks, "metadata": self.metadata, "files": self.files,
            "multiple": self.files.len()>1, "truncated": self.truncated,
            "add": self.add, "del": self.del,
        })
        .to_string()
    }
}
