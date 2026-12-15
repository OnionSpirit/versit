import type { Commit } from "../../ipc/history";
export type Edge = { from: number; to: number; boundary?: boolean };
export type GraphRow = {
  lane: number;
  introduced: boolean;
  before: string[];
  after: string[];
  edges: Edge[];
};
export function graph(commits: Commit[], filtered = false): GraphRow[] {
  const visible = new Set(commits.map((c) => c.oid));
  let lanes: string[] = [];
  return commits.map((commit) => {
    let lane = lanes.indexOf(commit.oid);
    const introduced = lane < 0;
    if (lane < 0) {
      lane = lanes.length;
      lanes.push(commit.oid);
    }
    const before = [...lanes];
    const after = lanes.filter((_, i) => i !== lane);
    let at = lane;
    const parents = commit.parents.filter(
      (parent) => !filtered || visible.has(parent),
    );
    for (const parent of parents) {
      if (!after.includes(parent)) {
        after.splice(at, 0, parent);
        at++;
      }
    }
    const edges: Edge[] = [];
    before.forEach((oid, i) => {
      if (i !== lane) edges.push({ from: i, to: after.indexOf(oid) });
    });
    parents.forEach((oid) =>
      edges.push({ from: lane, to: after.indexOf(oid) }),
    );
    if (filtered && parents.length < commit.parents.length)
      edges.push({ from: lane, to: lane, boundary: true });
    lanes = after;
    return { lane, introduced, before, after, edges };
  });
}
