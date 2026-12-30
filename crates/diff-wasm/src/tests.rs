use super::*;

#[test]
fn keeps_alignment_and_numbers_on_each_side() {
    let patch = Document::parse(
        "@@ -10,2 +20,3 @@ method\n context\n-old\n+new\n+extra\n\\ No newline at end of file\n"
            .into(),
        false,
    );
    assert_eq!((patch.add, patch.del), (2, 1));
    let h = &patch.hunks[0];
    assert_eq!((h.lines.len(), h.pairs.len()), (5, 4));
    let pairs = h
        .pairs
        .iter()
        .map(|&(a, b)| (h.text(a, &patch.source), h.text(b, &patch.source)))
        .collect::<Vec<_>>();
    assert_eq!(
        pairs,
        [
            ("context", "context"),
            ("old", "new"),
            ("", "extra"),
            (NOTE, NOTE)
        ]
    );
    assert_eq!(h.lines[1].old, Some(11));
    assert_eq!(h.lines[2].new, Some(21));
    assert_eq!(h.lines[3].old, None);
    assert_eq!(h.lines[3].new, Some(22));
}

#[test]
fn git_headers_inside_content_are_text() {
    let patch = Document::parse("diff --git a/a b/a\n@@ -0,0 +1 @@\n+<script>unsafe</script>\ndiff --git a/b b/b\n@@ -10 +1 @@\n--- value\n+++ value\n".into(), false);
    assert_eq!(patch.files.len(), 2);
    let summary: serde_json::Value = serde_json::from_str(&patch.summary()).unwrap();
    assert_eq!(summary["hunks"][1]["split"], 1);
    assert!(!patch.summary().contains("unsafe"));
    assert_eq!(patch.hunks[1].file, Some(1));
    assert_eq!(
        patch.hunks[0].text(Some(0), &patch.source),
        "<script>unsafe</script>"
    );
    assert_eq!((patch.add, patch.del), (2, 1));
    assert!(!patch.truncated);
}

#[test]
fn full_context_keeps_large_utf8_lines_and_last_change() {
    let text = format!(
        "@@ -1 +1 @@\n+{}\n{}-before\n+after\n",
        "🦀".repeat(4_100),
        " body\n".repeat(13_000)
    );
    let preview = Document::parse(text.clone(), false);
    assert!(preview.truncated);
    assert_eq!(preview.hunks[0].lines.len(), 11999);
    assert!(preview.hunks[0].lines[0].shortened);
    let full = Document::parse(text, true);
    assert!(!full.truncated);
    assert_eq!(
        full.hunks[0].text(Some(0), &full.source).chars().count(),
        4100
    );
    assert_eq!(full.hunks[0].text(Some(13002), &full.source), "after");
    assert_eq!(full.hunks[0].pairs.len(), 13002);
}

#[test]
fn binary_or_invalid_hunk_range_stays_metadata() {
    let d = Document::parse(
        "Binary files differ\n@@ -1,x +2 @@\n@@ -1 +1 @@invalid\n".into(),
        false,
    );
    assert!(d.hunks.is_empty());
    assert_eq!(d.metadata[0], "Binary files differ");
    let d = Document::parse("@@ -0,0 +1 @@\n+a\n".into(), false);
    assert_eq!(d.hunks[0].lines[0].new, Some(1));
}
