import type { Commit } from "../../ipc/history";
import {
  buildCombinedGraph,
  repositoryColor as color,
  repositoryColors as colors,
} from "../../../generated/diff/diff.js";
import { encodeGraphCommits, type Edge, type GraphRow } from "./graph";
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
export function repositoryColor(id: string) {
  return color(id);
}
export function repositoryColors(ids: readonly string[]) {
  return new Map<string, string>(JSON.parse(colors(JSON.stringify(ids))));
}
// Rust computes topology; this adapter restores the existing view objects from
// numeric buffers without copying messages, authors or OID strings into WASM.
export function globalGraph(inputs: RepositoryHistory[]): {
  rows: GlobalGraphRow[];
  lanes: number;
  more: string[];
} {
  const streams = [...inputs].sort((a, b) => a.repoId.localeCompare(b.repoId));
  const input: number[] = [streams.length],
    names: string[] = [],
    repos: number[] = [];
  const times = new Float64Array(
    streams.reduce((n, s) => n + s.commits.length, 0),
  );
  let time = 0;
  for (let s = 0; s < streams.length; s++) {
    const stream = streams[s];
    input.push(Number(stream.hasMore));
    encodeGraphCommits(stream.commits, input, names, repos, s);
    for (const c of stream.commits) times[time++] = c.timestamp;
  }
  const data = buildCombinedGraph(Uint32Array.from(input), times),
    keys: string[] = new Array(names.length);
  function key(id: number) {
    return (
      keys[id] ??
      (keys[id] = JSON.stringify([streams[repos[id]].repoId, names[id]]))
    );
  }
  let at = 0;
  const lanes = data[at++];
  const more = Array.from(
    data.subarray(at + 1, at + 1 + data[at]),
    (s) => streams[s].repoId,
  );
  at += 1 + data[at];
  const labels: string[][] = [];
  const layouts = data[at++];
  for (let i = 0; i < layouts; i++) {
    const n = data[at++];
    labels.push(
      Array.from(data.subarray(at, at + n), (s) => streams[s].repoId),
    );
    at += n;
  }
  // Stationary lines are immutable geometry and share a value within this result.
  const straight: Edge[] = [];
  let previous: string[] | undefined;
  function restore() {
    const n = data[at++];
    if (n === 0xffffffff) return previous!;
    const out = new Array<string>(n);
    for (let i = 0; i < n; i++) {
      const id = data[at++];
      if (id !== 0xffffffff) out[i] = key(id);
    }
    return out;
  }
  const count = data[at++],
    rows: GlobalGraphRow[] = new Array(count);
  for (let r = 0; r < count; r++) {
    const s = data[at++],
      index = data[at++],
      layout = data[at++],
      lane = data[at++],
      introduced = !!data[at++];
    const before = restore(),
      after = restore();
    previous = after;
    const edgeCount = data[at++],
      edges: Edge[] = new Array(edgeCount);
    for (let e = 0; e < edgeCount; e++) {
      const from = data[at++],
        to = data[at++],
        boundary = !!data[at++];
      edges[e] =
        !boundary && from === to
          ? (straight[from] ??= Object.freeze({ from, to }))
          : boundary
            ? { from, to, boundary }
            : { from, to };
    }
    const stream = streams[s];
    rows[r] = {
      repoId: stream.repoId,
      commit: stream.commits[index],
      key: before[lane],
      laneRepos: labels[layout],
      graph: { lane, introduced, before, after, edges },
    };
  }
  return { rows, lanes, more };
}
