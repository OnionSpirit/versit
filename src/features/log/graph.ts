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
  const visible = filtered ? new Set(commits.map((c) => c.oid)) : null;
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
    const present = new Set(after);
    const parents = commit.parents.filter(
      (parent) => visible === null || visible.has(parent),
    );
    for (const parent of parents) {
      if (!present.has(parent)) {
        after.splice(at, 0, parent);
        present.add(parent);
        at++;
      }
    }
    const positions = new Map(after.map((oid, index) => [oid, index]));
    const edges: Edge[] = [];
    before.forEach((oid, i) => {
      if (i !== lane) edges.push({ from: i, to: positions.get(oid)! });
    });
    parents.forEach((oid) =>
      edges.push({ from: lane, to: positions.get(oid)! }),
    );
    if (filtered && parents.length < commit.parents.length)
      edges.push({ from: lane, to: lane, boundary: true });
    lanes = after;
    return { lane, introduced, before, after, edges };
  });
}
