import { invoke } from "@tauri-apps/api/core";
import type { Snapshot } from "./repository";
export type MergeState = {
  kind:
    | "idle"
    | "merge"
    | "rebase"
    | "cherryPick"
    | "revert"
    | "dropRestore"
    | "unmerged"
    | "unsupported";
  token: string;
  head: string | null;
  other: string | null;
  conflicts: string[];
  canContinue: boolean;
  canAbort: boolean;
  canSkip?: boolean;
  canAmend?: boolean;
  diagnostic: string | null;
};
export type MergePreview = {
  source: string;
  oid: string;
  head: string;
  mode: "fastForward" | "merge" | "upToDate";
  paths: string[];
  token: string;
};
export type MergeAction =
  | { kind: "start"; source: string; token: string }
  | { kind: "continue" | "abort"; token: string; confirmed: true };
export const merge = {
  preview: (root: Snapshot, source: string) =>
    invoke<MergePreview>("preview_merge", { repoId: root.repoId, source }),
  change: (root: Snapshot, action: MergeAction) =>
    invoke<void>("change_merge", {
      repoId: root.repoId,
      generation: root.generation,
      action,
    }),
};
