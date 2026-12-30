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
      const keys = new Map<string, string>();
      const key = (oid: string) => {
        let value = keys.get(oid);
        if (value === undefined) {
          value = JSON.stringify([input.repoId, oid]);
          keys.set(oid, value);
        }
        return value;
      };
      return { ...input, rows, index: 0, live: [] as string[], key };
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
        result[positions.offsets[index] + lane] = stream.key(oid);
      });
    });
    return result;
  };
  let beforeLayout = layout();
  let afterState = state(beforeLayout);
  const initialMore = streams
    .filter((stream) => stream.hasMore && stream.commits.length === 0)
    .map((stream) => stream.repoId);
  if (initialMore.length) return { rows, lanes, more: initialMore };
  while (true) {
    // The streams already have stable repository order. A linear selection
    // retains that tie-break without sorting every remaining head for each row.
    let nextIndex = -1;
    for (let index = 0; index < streams.length; index++) {
      const stream = streams[index];
      if (
        stream.index < stream.commits.length &&
        (nextIndex < 0 ||
          stream.commits[stream.index].timestamp >
            streams[nextIndex].commits[streams[nextIndex].index].timestamp)
      ) {
        nextIndex = index;
      }
    }
    if (nextIndex < 0) return { rows, lanes, more: [] };
    const next = streams[nextIndex];
    const commit = next.commits[next.index];
    const local = next.rows[next.index];
    const beforeOffset = beforeLayout.offsets[nextIndex];
    const before = local.introduced ? afterState.slice() : afterState;
    if (local.introduced) {
      local.before.forEach((oid, lane) => {
        before[beforeOffset + lane] = next.key(oid);
      });
    }
    next.index++;
    next.live = local.after;
    const nextWidth = Math.max(
      next.commits.length ? 1 : 0,
      next.live.length,
      next.rows[next.index]?.before.length ?? 0,
    );
    const oldWidth =
      (beforeLayout.offsets[nextIndex + 1] ?? beforeLayout.laneRepos.length) -
      beforeOffset;
    // Repository widths usually stay fixed while traversing a branch. Reuse
    // those offsets and labels until a merge introduces or removes a lane.
    const afterLayout = nextWidth === oldWidth ? beforeLayout : layout();
    if (afterLayout === beforeLayout) {
      afterState = before.slice();
      for (let lane = 0; lane < oldWidth; lane++) {
        if (lane < next.live.length) {
          afterState[beforeOffset + lane] = next.key(next.live[lane]);
        } else {
          delete afterState[beforeOffset + lane];
        }
      }
    } else {
      afterState = state(afterLayout);
    }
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
      key: next.key(commit.oid),
      laneRepos: beforeLayout.laneRepos,
      graph: {
        lane: local.lane + beforeOffset,
        introduced: local.introduced,
        before,
        after: afterState,
        edges,
      },
    });
    beforeLayout = afterLayout;
    if (next.hasMore && next.index === next.commits.length) {
      return { rows, lanes, more: [next.repoId] };
    }
  }
}
