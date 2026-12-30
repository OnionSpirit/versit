//! Git lane topology over numeric identifiers. OID text stays in the view.
use std::collections::HashSet;
const NONE: u32 = u32::MAX;
#[derive(Clone)]
struct Row {
    lane: u32,
    introduced: bool,
    before: std::ops::Range<usize>,
    after: std::ops::Range<usize>,
    edges: std::ops::Range<usize>,
}

struct Commit<'a> {
    oid: u32,
    parents: &'a [u32],
}
struct Local {
    rows: Vec<Row>,
    ids: Vec<u32>,
    edges: Vec<(u32, u32, bool)>,
}
fn local(commits: &[Commit<'_>], filtered: bool) -> Local {
    let visible = filtered.then(|| commits.iter().map(|c| c.oid).collect::<HashSet<_>>());
    let mut graph = Local {
        rows: Vec::with_capacity(commits.len()),
        ids: Vec::with_capacity(commits.len() * 2),
        edges: Vec::with_capacity(commits.len()),
    };
    let mut lanes: Vec<u32> = Vec::new();
    let mut scratch: Vec<u32> = Vec::new();
    for commit in commits {
        let existing = lanes.iter().position(|oid| *oid == commit.oid);
        let introduced = existing.is_none();
        if introduced && let Some(previous) = graph.rows.last_mut() {
            previous.after.end += 1;
            graph.ids.push(commit.oid);
        }
        let lane = existing.unwrap_or_else(|| {
            lanes.push(commit.oid);
            lanes.len() - 1
        });
        let before_start = graph.ids.len();
        graph.ids.extend_from_slice(&lanes);
        let before = before_start..graph.ids.len();
        scratch.clear();
        scratch.extend(
            lanes
                .iter()
                .enumerate()
                .filter_map(|(i, id)| (i != lane).then_some(*id)),
        );
        let mut at = lane;
        let mut kept = 0;
        for &parent in commit.parents {
            if visible.as_ref().is_none_or(|v| v.contains(&parent)) {
                kept += 1;
                if !scratch.contains(&parent) {
                    scratch.insert(at, parent);
                    at += 1;
                }
            }
        }
        let edges_start = graph.edges.len();
        for (i, id) in lanes.iter().enumerate() {
            if i != lane {
                graph.edges.push((
                    i as u32,
                    scratch.iter().position(|p| p == id).unwrap() as u32,
                    false,
                ));
            }
        }
        for parent in commit.parents {
            if visible.as_ref().is_none_or(|v| v.contains(parent)) {
                graph.edges.push((
                    lane as u32,
                    scratch.iter().position(|id| id == parent).unwrap() as u32,
                    false,
                ));
            }
        }
        if filtered && kept < commit.parents.len() {
            graph.edges.push((lane as u32, lane as u32, true));
        }
        let after_start = graph.ids.len();
        graph.ids.extend_from_slice(&scratch);
        let after = after_start..graph.ids.len();
        graph.rows.push(Row {
            lane: lane as u32,
            introduced,
            before,
            after,
            edges: edges_start..graph.edges.len(),
        });
        std::mem::swap(&mut lanes, &mut scratch);
    }
    graph
}
struct Reader<'a> {
    data: &'a [u32],
    at: usize,
}
impl<'a> Reader<'a> {
    fn next(&mut self) -> Result<u32, String> {
        let v = self
            .data
            .get(self.at)
            .copied()
            .ok_or("Incomplete graph input")?;
        self.at += 1;
        Ok(v)
    }
    fn commits(&mut self) -> Result<Vec<Commit<'a>>, String> {
        let count = self.next()? as usize;
        if count > self.data.len().saturating_sub(self.at) / 2 {
            return Err("Invalid graph commit count".into());
        }
        let mut commits = Vec::with_capacity(count);
        for _ in 0..count {
            let oid = self.next()?;
            let count = self.next()? as usize;
            let end = self
                .at
                .checked_add(count)
                .filter(|end| *end <= self.data.len())
                .ok_or("Invalid graph parent count")?;
            let parents = &self.data[self.at..end];
            if oid == NONE || parents.contains(&NONE) {
                return Err("Invalid graph node identifier".into());
            }
            self.at = end;
            commits.push(Commit { oid, parents });
        }
        Ok(commits)
    }
}
fn pack_ids(out: &mut Vec<u32>, ids: &[u32]) {
    out.push(ids.len() as u32);
    out.extend_from_slice(ids);
}
fn pack_edges(out: &mut Vec<u32>, edges: &[(u32, u32, bool)]) {
    out.push(edges.len() as u32);
    for &(from, to, boundary) in edges {
        out.extend([from, to, u32::from(boundary)]);
    }
}
fn local_packed(data: &[u32], filtered: bool) -> Result<Vec<u32>, String> {
    let mut r = Reader { data, at: 0 };
    let graph = local(&r.commits()?, filtered);
    if r.at != data.len() {
        return Err("Trailing graph input".into());
    }
    let mut out = Vec::with_capacity(data.len() * 3);
    out.push(graph.rows.len() as u32);
    let mut previous: Option<&[u32]> = None;
    for row in &graph.rows {
        out.extend([row.lane, u32::from(row.introduced)]);
        let before = &graph.ids[row.before.clone()];
        let after = &graph.ids[row.after.clone()];
        if previous == Some(before) {
            out.push(NONE);
        } else {
            pack_ids(&mut out, before);
        }
        pack_ids(&mut out, after);
        pack_edges(&mut out, &graph.edges[row.edges.clone()]);
        previous = Some(after);
    }
    Ok(out)
}
struct Stream {
    graph: Local,
    count: usize,
    index: usize,
    start: usize,
    has_more: bool,
    live: std::ops::Range<usize>,
}
impl Stream {
    fn live(&self) -> &[u32] {
        &self.graph.ids[self.live.clone()]
    }
    fn width(&self) -> usize {
        usize::from(self.count > 0).max(self.live.len()).max(
            self.graph
                .rows
                .get(self.index)
                .map_or(0, |r| r.before.len()),
        )
    }
}
#[derive(Clone)]
struct Layout {
    offsets: Vec<usize>,
    repos: Vec<u32>,
}
fn layout(streams: &[Stream]) -> Layout {
    let mut repos = Vec::new();
    let offsets = streams
        .iter()
        .enumerate()
        .map(|(i, s)| {
            let offset = repos.len();
            repos.extend(std::iter::repeat_n(i as u32, s.width()));
            offset
        })
        .collect();
    Layout { offsets, repos }
}
fn state(streams: &[Stream], layout: &Layout) -> Vec<u32> {
    let mut state = vec![NONE; layout.repos.len()];
    for (i, s) in streams.iter().enumerate() {
        state[layout.offsets[i]..layout.offsets[i] + s.live.len()].copy_from_slice(s.live());
    }
    state
}
fn combined_packed(data: &[u32], times: &[f64]) -> Result<Vec<u32>, String> {
    let mut r = Reader { data, at: 0 };
    let count = r.next()? as usize;
    if count > data.len() / 2 {
        return Err("Invalid graph stream count".into());
    }
    let mut streams = Vec::with_capacity(count);
    let mut start = 0;
    for _ in 0..count {
        let has_more = r.next()? != 0;
        let commits = r.commits()?;
        let count = commits.len();
        streams.push(Stream {
            graph: local(&commits, false),
            count,
            index: 0,
            start,
            has_more,
            live: 0..0,
        });
        start += count;
    }
    if r.at != data.len() || start != times.len() || times.iter().any(|t| !t.is_finite()) {
        return Err("Invalid graph timestamps or trailing input".into());
    }
    let mut current = layout(&streams);
    let mut layouts = vec![current.repos.clone()];
    let mut lanes = current.repos.len();
    let mut layout_id = 0;
    let mut after = state(&streams, &current);
    let mut more = streams
        .iter()
        .enumerate()
        .filter_map(|(i, s)| (s.has_more && s.count == 0).then_some(i as u32))
        .collect::<Vec<_>>();
    let mut packed = Vec::with_capacity(data.len() * 3);
    let mut emitted = 0;
    if more.is_empty() {
        loop {
            let mut selected = None;
            for (i, s) in streams.iter().enumerate() {
                if s.index < s.count
                    && selected.is_none_or(|old: usize| {
                        times[s.start + s.index] > times[streams[old].start + streams[old].index]
                    })
                {
                    selected = Some(i);
                }
            }
            let Some(index) = selected else {
                break;
            };
            let s = &mut streams[index];
            let commit = s.index;
            let row = s.graph.rows[commit].clone();
            let before_offset = current.offsets[index];
            let mut same = emitted > 0;
            if row.introduced {
                for (i, id) in s.graph.ids[row.before.clone()].iter().enumerate() {
                    if after[before_offset + i] != *id {
                        same = false;
                        after[before_offset + i] = *id;
                    }
                }
            }
            packed.extend([
                index as u32,
                commit as u32,
                layout_id as u32,
                row.lane + before_offset as u32,
                u32::from(row.introduced),
            ]);
            if same {
                packed.push(NONE);
            } else {
                pack_ids(&mut packed, &after);
            }
            s.index += 1;
            s.live = row.after;
            let old_width = current
                .offsets
                .get(index + 1)
                .copied()
                .unwrap_or(current.repos.len())
                - before_offset;
            let changed = s.width() != old_width;
            let after_layout = changed.then(|| layout(&streams));
            let next = after_layout.as_ref().unwrap_or(&current);
            if changed {
                after = state(&streams, next);
            } else {
                let live = streams[index].live();
                for lane in 0..old_width {
                    after[before_offset + lane] = live.get(lane).copied().unwrap_or(NONE);
                }
            }
            pack_ids(&mut packed, &after);
            let extra = streams
                .iter()
                .enumerate()
                .filter(|(i, _)| *i != index)
                .map(|(_, s)| s.live.len())
                .sum::<usize>();
            packed.push((row.edges.len() + extra) as u32);
            for &(from, to, b) in &streams[index].graph.edges[row.edges] {
                packed.extend([
                    from + before_offset as u32,
                    to + next.offsets[index] as u32,
                    u32::from(b),
                ]);
            }
            for (i, s) in streams.iter().enumerate() {
                if i != index {
                    for lane in 0..s.live.len() {
                        packed.extend([
                            (current.offsets[i] + lane) as u32,
                            (next.offsets[i] + lane) as u32,
                            0,
                        ]);
                    }
                }
            }
            emitted += 1;
            if changed {
                layouts.push(next.repos.clone());
                layout_id = layouts.len() - 1;
            }
            lanes = lanes.max(next.repos.len());
            if let Some(next) = after_layout {
                current = next;
            }
            if streams[index].has_more && streams[index].index == streams[index].count {
                more.push(index as u32);
                break;
            }
        }
    }
    let mut out = Vec::with_capacity(
        packed.len() + layouts.iter().map(|l| l.len() + 1).sum::<usize>() + more.len() + 4,
    );
    out.push(lanes as u32);
    pack_ids(&mut out, &more);
    out.push(layouts.len() as u32);
    for l in layouts {
        pack_ids(&mut out, &l);
    }
    out.push(emitted);
    out.extend(packed);
    Ok(out)
}
const COLORS: [&str; 6] = ["--blue", "--mauve", "--green", "--peach", "--teal", "--red"];
pub fn repository_color_value(id: &str) -> String {
    let h = id.chars().fold(2_166_136_261_u32, |h, c| {
        (h ^ u32::from(c)).wrapping_mul(16_777_619)
    });
    format!("var({})", COLORS[h as usize % 6])
}
pub fn repository_colors_json(payload: &str) -> Result<String, String> {
    let mut ids: Vec<String> = serde_json::from_str(payload).map_err(|e| e.to_string())?;
    ids.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
    let palette = ["--yellow", "--sky", "--lavender"]
        .into_iter()
        .chain(COLORS)
        .map(|c| format!("var({c})"))
        .collect::<Vec<_>>();
    let mut used = HashSet::new();
    let colors = ids
        .into_iter()
        .map(|id| {
            if used.len() == palette.len() {
                used.clear();
            }
            let preferred = repository_color_value(&id);
            let color = if used.contains(&preferred) {
                palette.iter().find(|c| !used.contains(*c)).unwrap().clone()
            } else {
                preferred
            };
            used.insert(color.clone());
            (id, color)
        })
        .collect::<Vec<_>>();
    serde_json::to_string(&colors).map_err(|e| e.to_string())
}
#[cfg(target_arch = "wasm32")]
mod exports {
    use wasm_bindgen::prelude::*;
    #[wasm_bindgen(js_name=buildLocalGraph)]
    pub fn local(data: &[u32], filtered: bool) -> Result<Vec<u32>, JsValue> {
        super::local_packed(data, filtered).map_err(|e| e.into())
    }
    #[wasm_bindgen(js_name=buildCombinedGraph)]
    pub fn combined(data: &[u32], times: &[f64]) -> Result<Vec<u32>, JsValue> {
        super::combined_packed(data, times).map_err(|e| e.into())
    }
    #[wasm_bindgen(js_name=repositoryColor)]
    pub fn color(id: &str) -> String {
        super::repository_color_value(id)
    }
    #[wasm_bindgen(js_name=repositoryColors)]
    pub fn colors(payload: &str) -> Result<String, JsValue> {
        super::repository_colors_json(payload).map_err(|e| e.into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn retains_duplicate_edges_and_the_next_independent_tip() {
        let commits = [
            Commit {
                oid: 0,
                parents: &[1, 2, 1],
            },
            Commit {
                oid: 1,
                parents: &[3],
            },
            Commit {
                oid: 2,
                parents: &[3],
            },
            Commit {
                oid: 3,
                parents: &[],
            },
        ];
        let g = local(&commits, false);
        let r = &g.rows[0];
        assert_eq!(&g.ids[r.after.clone()], &[1, 2]);
        assert_eq!(
            &g.edges[r.edges.clone()],
            &[(0, 0, false), (0, 1, false), (0, 0, false)]
        );
        let independent = local(
            &[
                Commit {
                    oid: 0,
                    parents: &[],
                },
                Commit {
                    oid: 1,
                    parents: &[2],
                },
            ],
            false,
        );
        assert_eq!(&independent.ids[independent.rows[0].after.clone()], &[1]);
    }
    #[test]
    fn filtered_graph_ends_hidden_parents() {
        let g = local(
            &[
                Commit {
                    oid: 0,
                    parents: &[1, 2],
                },
                Commit {
                    oid: 1,
                    parents: &[],
                },
            ],
            true,
        );
        assert_eq!(
            &g.edges[g.rows[0].edges.clone()],
            &[(0, 0, false), (0, 0, true)]
        );
    }
    #[test]
    fn empty_partial_page_stops_without_reading_unbounded_chronology() {
        let result = combined_packed(&[2, 1, 0, 0, 1, 0, 0], &[5.0]).unwrap();
        assert_eq!(&result[..3], &[1, 1, 0]);
        assert_eq!(result.last(), Some(&0));
    }
    #[test]
    fn refuses_truncated_and_reserved_node_inputs() {
        assert!(local_packed(&[1, 0, 2, 1], false).is_err());
        assert!(local_packed(&[1, NONE, 0], false).is_err());
        assert!(local_packed(&[1, 0, 1, NONE], false).is_err());
        assert!(local_packed(&[0, 1], false).is_err());
    }
    #[test]
    fn refuses_missing_or_nonfinite_timestamps() {
        let input = &[1, 0, 1, 0, 0];
        assert!(combined_packed(input, &[]).is_err());
        assert!(combined_packed(input, &[f64::NAN]).is_err());
        assert!(combined_packed(input, &[f64::INFINITY]).is_err());
        assert!(combined_packed(input, &[5.0]).is_ok());
    }
    #[test]
    fn color_hash_uses_unicode_codepoints_and_utf16_order() {
        let colors: Vec<(String, String)> = serde_json::from_str(
            &repository_colors_json(r#"["é","e","🦀","🚀","\ue000","\ud800\udc00","A","a"]"#)
                .unwrap(),
        )
        .unwrap();
        assert_eq!(colors[0], ("A".into(), "var(--blue)".into()));
        assert_eq!(colors[4], ("𐀀".into(), "var(--mauve)".into()));
        assert_eq!(colors[7], ("\u{e000}".into(), "var(--lavender)".into()));
    }
}
