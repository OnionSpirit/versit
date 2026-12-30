use super::{Document, Hunk, Kind};
use leptos::{mount::mount_to, prelude::*};
use wasm_bindgen::prelude::*;
use web_sys::HtmlElement;

#[wasm_bindgen]
pub struct PatchDocument(Document);

/// Keep Leptos' owner alive only while the matching block is mounted.
#[wasm_bindgen]
pub struct Page {
    _handle: Box<dyn std::any::Any>,
}

fn line(h: &Hunk, source: &str, index: Option<usize>, old_side: bool) -> impl IntoView + use<> {
    let line = index.map(|i| &h.lines[i]);
    let (class, sign) = match line.map(|l| l.kind) {
        Some(Kind::Added) => ("line added", "+"),
        Some(Kind::Removed) => ("line removed", "−"),
        Some(Kind::Note) => ("line patch-note", " "),
        Some(Kind::Context) => ("line", " "),
        None => ("line blank", " "),
    };
    let number = line
        .and_then(|l| if old_side { l.old } else { l.new })
        .map(|n| n.to_string())
        .unwrap_or_default();
    let mut text = h.text(index, source).to_owned();
    if line.is_some_and(|l| l.shortened) {
        text.push_str(" … [line truncated]");
    }
    view! { <div class=class><span class="number">{number}</span><b>{sign}</b><code>{text}</code></div> }
}

#[wasm_bindgen]
impl PatchDocument {
    #[wasm_bindgen(constructor)]
    pub fn new(source: String, full: bool) -> Self {
        Self(Document::parse(source, full))
    }
    pub fn summary(&self) -> String {
        self.0.summary()
    }

    pub fn mount(
        &self,
        host: HtmlElement,
        index: usize,
        split: bool,
        start: usize,
        count: usize,
    ) -> Result<Page, JsValue> {
        let h = self.0.hunks.get(index).ok_or("Unknown hunk")?;
        let source = &self.0.source;
        let end = start.checked_add(count).ok_or("Invalid line range")?;
        let handle: Box<dyn std::any::Any> = if split {
            let pairs = h.pairs.get(start..end).ok_or("Invalid pair range")?;
            let rows = pairs
                .iter()
                .map(|&(left, right)| {
                    let a = line(h, source, left, true);
                    let b = line(h, source, right, false);
                    view! { <div class="pair">{a}{b}</div> }
                })
                .collect_view();
            Box::new(mount_to(host, move || rows))
        } else {
            let lines = h.lines.get(start..end).ok_or("Invalid line range")?;
            let rows = lines
                .iter()
                .enumerate()
                .map(|(i, l)| line(h, source, Some(start + i), l.kind == Kind::Removed))
                .collect_view();
            Box::new(mount_to(host, move || rows))
        };
        Ok(Page { _handle: handle })
    }
}
