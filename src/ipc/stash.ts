import { invoke } from "@tauri-apps/api/core";
import type { Layer, Snapshot } from "./repository";
import type { ChangedFile } from "./history";
export type StashDiff = {
  layer: Layer;
  oid: string;
  parent: string | null;
  files: ChangedFile[];
}[];
export type StashEntry = {
  index: number;
  oid: string;
  message: string;
  canDrop: boolean;
  popToken: string | null;
};
export type StashAction =
  | { kind: "push"; message: string; includeUntracked: boolean }
  | { kind: "apply"; index: number; oid: string }
  | {
      kind: "pop";
      index: number;
      oid: string;
      confirmed: true;
      token: string;
    }
  | { kind: "drop"; index: number; oid: string; confirmed: true };
export type Outcome = { conflicts: string[]; oid: string | null };
export const stash = {
  list: (root: Snapshot) =>
    invoke<StashEntry[]>("list_stashes", { repoId: root.repoId }),
  diff: (root: Snapshot, entry: StashEntry) =>
    invoke<StashDiff>("stash_diff", {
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
