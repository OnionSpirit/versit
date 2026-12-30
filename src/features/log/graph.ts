import type { Commit } from "../../ipc/history";
import { buildLocalGraph } from "../../../generated/diff/diff.js";
export type Edge = {
  readonly from: number;
  readonly to: number;
  readonly boundary?: boolean;
};
export type GraphRow = {
  lane: number;
  introduced: boolean;
  before: string[];
  after: string[];
  edges: Edge[];
};
// Encode OID references as integers. Rust owns topology and lane placement;
// commit display data and the OID strings remain in the frontend.
export function encodeGraphCommits(
  commits: Commit[],
  data: number[],
  names: string[],
  repos?: number[],
  repository = 0,
) {
  const ids = new Map<string, number>();
  function intern(oid: string) {
    let id = ids.get(oid);
    if (id === undefined) {
      id = names.length;
      names.push(oid);
      ids.set(oid, id);
      repos?.push(repository);
    }
    return id;
  }
  data.push(commits.length);
  for (const c of commits) {
    data.push(intern(c.oid), c.parents.length);
    for (const parent of c.parents) data.push(intern(parent));
  }
}
// Recompute from the current input on every call, including in-place changes.
export function graph(commits: Commit[], filtered = false): GraphRow[] {
  const input: number[] = [],
    names: string[] = [];
  encodeGraphCommits(commits, input, names);
  const data = buildLocalGraph(Uint32Array.from(input), filtered);
  let at = 0;
  const count = data[at++];
  const rows: GraphRow[] = new Array(count);
  let previous: string[] | undefined;
  function restore() {
    const length = data[at++];
    if (length === 0xffffffff) return previous!;
    const out = new Array<string>(length);
    for (let i = 0; i < length; i++) out[i] = names[data[at++]];
    return out;
  }
  for (let r = 0; r < count; r++) {
    const lane = data[at++],
      introduced = !!data[at++],
      before = restore(),
      after = restore();
    previous = after;
    const count = data[at++],
      edges: Edge[] = new Array(count);
    for (let e = 0; e < count; e++) {
      const from = data[at++],
        to = data[at++],
        boundary = !!data[at++];
      edges[e] = boundary ? { from, to, boundary } : { from, to };
    }
    rows[r] = { lane, introduced, before, after, edges };
  }
  return rows;
}
