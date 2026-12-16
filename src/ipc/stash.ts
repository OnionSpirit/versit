import { invoke } from "@tauri-apps/api/core";
import type { Snapshot, Patch } from "./repository";
export type StashEntry = {
  index: number;
  oid: string;
  message: string;
  canDrop: boolean;
};
export type StashAction =
  | { kind: "push"; message: string; includeUntracked: boolean }
  | { kind: "apply"; index: number; oid: string }
  | { kind: "drop"; index: number; oid: string; confirmed: true };
export type Outcome = { conflicts: string[]; oid: string | null };
export const stash = {
  list: (root: Snapshot) =>
    invoke<StashEntry[]>("list_stashes", { repoId: root.repoId }),
  diff: (root: Snapshot, entry: StashEntry) =>
    invoke<Patch>("stash_diff", {
      repoId: root.repoId,
      index: entry.index,
      oid: entry.oid,
    }),
  change: (root: Snapshot, action: StashAction) =>
    invoke<Outcome>("change_stash", {
      repoId: root.repoId,
      generation: root.generation,
      request: { head: root.head, branch: root.branch, action },
    }),
};
