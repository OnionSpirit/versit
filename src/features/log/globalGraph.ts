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

/** Merge already topologically ordered streams without reordering either stream.
 * An exhausted partial page stops the merge because the unknown next timestamp
 * cannot be bounded when commit clocks are skewed.
 */
export function globalGraph(inputs: RepositoryHistory[]): {
  rows: GlobalGraphRow[];
  lanes: number;
  laneRepos: string[];
  more: string[];
} {
  const laneRepos: string[] = [];
  const streams = [...inputs]
    .sort((a, b) => a.repoId.localeCompare(b.repoId))
    .map((input) => {
      const rows = graph(input.commits);
      const width = Math.max(
        1,
        ...rows.map((row) => Math.max(row.before.length, row.after.length)),
      );
      const offset = laneRepos.length;
      laneRepos.push(...Array<string>(width).fill(input.repoId));
      return { ...input, rows, offset, index: 0, live: [] as string[] };
    });
  const rows: GlobalGraphRow[] = [];
  const state = () => {
    // Sparse arrays preserve absolute lane indices while map/forEach omit gaps.
    const result = new Array<string>(laneRepos.length);
    for (const stream of streams)
      stream.live.forEach((oid, lane) => {
        result[stream.offset + lane] = JSON.stringify([stream.repoId, oid]);
      });
    return result;
  };
  while (true) {
    const more = streams
      .filter(
        (stream) => stream.hasMore && stream.index === stream.commits.length,
      )
      .map((stream) => stream.repoId);
    if (more.length) return { rows, lanes: laneRepos.length, laneRepos, more };
    const next = streams
      .filter((stream) => stream.index < stream.commits.length)
      .sort(
        (a, b) =>
          b.commits[b.index].timestamp - a.commits[a.index].timestamp ||
          a.repoId.localeCompare(b.repoId),
      )[0];
    if (!next) return { rows, lanes: laneRepos.length, laneRepos, more: [] };
    const commit = next.commits[next.index];
    const local = next.rows[next.index++];
    next.live = local.before;
    const before = state();
    const edges = local.edges.map((edge) => ({
      ...edge,
      from: edge.from + next.offset,
      to: edge.to + next.offset,
    }));
    for (const stream of streams) {
      if (stream === next) continue;
      stream.live.forEach((_, lane) =>
        edges.push({ from: stream.offset + lane, to: stream.offset + lane }),
      );
    }
    next.live = local.after;
    rows.push({
      repoId: next.repoId,
      commit,
      key: JSON.stringify([next.repoId, commit.oid]),
      graph: {
        lane: local.lane + next.offset,
        introduced: local.introduced,
        before,
        after: state(),
        edges,
      },
    });
  }
}
