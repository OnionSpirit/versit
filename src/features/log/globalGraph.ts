import type { Commit } from "../../ipc/history";
import { graph, type GraphRow } from "./graph";

export type RepositoryHistory = {
  repoId: string;
  commits: Commit[];
  hasMore: boolean;
};
export type GlobalGraphRow = {
  repoId: string;
  commit: Commit;
  key: string;
  graph: GraphRow;
  laneRepos: string[];
};
const colors = ["--blue", "--mauve", "--green", "--peach", "--teal", "--red"];
export function repositoryColor(repoId: string): string {
  let hash = 2166136261;
  for (const character of repoId) {
    hash ^= character.codePointAt(0)!;
    hash = Math.imul(hash, 16777619);
  }
  return `var(${colors[(hash >>> 0) % colors.length]})`;
}

// Keep the usual color when possible. Reserve colors across the whole project,
// so hiding a repository or paging the log never recolors the others.
export function repositoryColors(ids: readonly string[]) {
  const palette = ["--yellow", "--sky", "--lavender", ...colors].map(
    (color) => `var(${color})`,
  );
  const assigned = new Map<string, string>();
  const used = new Set<string>();
  for (const id of [...ids].sort()) {
    if (used.size === palette.length) used.clear();
    const preferred = repositoryColor(id);
    const color = used.has(preferred)
      ? palette.find((candidate) => !used.has(candidate))!
      : preferred;
    used.add(color);
    assigned.set(id, color);
  }
  return assigned;
}

/** Merge already topologically ordered streams without reordering either stream.
 * An exhausted partial page stops the merge because the unknown next timestamp
 * cannot be bounded when commit clocks are skewed.
 */
export function globalGraph(inputs: RepositoryHistory[]): {
  rows: GlobalGraphRow[];
  lanes: number;
  more: string[];
} {
  const streams = [...inputs]
    .sort((a, b) => a.repoId.localeCompare(b.repoId))
    .map((input) => {
      const rows = graph(input.commits);
      return { ...input, rows, index: 0, live: [] as string[] };
    });
  const rows: GlobalGraphRow[] = [];
  let lanes = 0;
  const layout = () => {
    const laneRepos: string[] = [];
    const offsets = streams.map((stream) => {
      const offset = laneRepos.length;
      // Only a live branch needs an extra lane. Reserve the next introduced
      // tip at the previous row's bottom so other streams can move around it.
      const width = Math.max(
        stream.commits.length ? 1 : 0,
        stream.live.length,
        stream.rows[stream.index]?.before.length ?? 0,
      );
      laneRepos.push(...Array<string>(width).fill(stream.repoId));
      return offset;
    });
    lanes = Math.max(lanes, laneRepos.length);
    return { offsets, laneRepos };
  };
  const state = (positions: ReturnType<typeof layout>) => {
    // Sparse arrays preserve absolute lane indices while map/forEach omit gaps.
    const result = new Array<string>(positions.laneRepos.length);
    streams.forEach((stream, index) => {
      stream.live.forEach((oid, lane) => {
        result[positions.offsets[index] + lane] = JSON.stringify([
          stream.repoId,
          oid,
        ]);
      });
    });
    return result;
  };
  let beforeLayout = layout();
  while (true) {
    const more = streams
      .filter(
        (stream) => stream.hasMore && stream.index === stream.commits.length,
      )
      .map((stream) => stream.repoId);
    if (more.length) return { rows, lanes, more };
    const next = streams
      .filter((stream) => stream.index < stream.commits.length)
      .sort(
        (a, b) =>
          b.commits[b.index].timestamp - a.commits[a.index].timestamp ||
          a.repoId.localeCompare(b.repoId),
      )[0];
    if (!next) return { rows, lanes, more: [] };
    const commit = next.commits[next.index];
    const local = next.rows[next.index];
    const nextIndex = streams.indexOf(next);
    const beforeOffset = beforeLayout.offsets[nextIndex];
    next.live = local.before;
    const before = state(beforeLayout);
    next.index++;
    next.live = local.after;
    const afterLayout = layout();
    const afterOffset = afterLayout.offsets[nextIndex];
    const edges = local.edges.map((edge) => ({
      ...edge,
      from: edge.from + beforeOffset,
      to: edge.to + afterOffset,
    }));
    streams.forEach((stream, index) => {
      if (stream === next) return;
      stream.live.forEach((_, lane) =>
        edges.push({
          from: beforeLayout.offsets[index] + lane,
          to: afterLayout.offsets[index] + lane,
        }),
      );
    });
    rows.push({
      repoId: next.repoId,
      commit,
      key: JSON.stringify([next.repoId, commit.oid]),
      laneRepos: beforeLayout.laneRepos,
      graph: {
        lane: local.lane + beforeOffset,
        introduced: local.introduced,
        before,
        after: state(afterLayout),
        edges,
      },
    });
    beforeLayout = afterLayout;
  }
}
