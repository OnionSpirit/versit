import { invoke } from "@tauri-apps/api/core";
import type { Snapshot } from "./repository";

export type ReplayRequest =
  | { kind: "rebase"; branch: string; onto: string; interactive: boolean }
  | { kind: "cherryPick"; branch: string; commits: string[]; mainline?: number }
  | { kind: "drop"; branch: string; commits: string[] }
  | { kind: "reword"; branch: string; commit: string }
  | { kind: "revert"; branch: string; commit: string; mainline?: number }
  | { kind: "merge"; branch: string; source: string };
export type ReplayCommit = {
  oid: string;
  subject: string;
  author: string;
  message: string;
};
export type ReplayStep = {
  oid: string;
  action: "pick" | "reword" | "edit" | "squash" | "fixup" | "drop";
  message?: string;
};
export type ReplayPreview = {
  request: ReplayRequest;
  token: string;
  head: string;
  currentBranch: string;
  branchOid: string;
  targetOid: string;
  commits: ReplayCommit[];
  paths: string[];
  autostash?: boolean;
  mode?: "fastForward" | "merge" | "upToDate" | null;
};
export type ReplayAction =
  | {
      kind: "start";
      request: ReplayRequest;
      token: string;
      steps?: ReplayStep[];
    }
  | { kind: "continue" | "abort" | "skip"; token: string; confirmed: true }
  | { kind: "amend"; token: string; confirmed: true; message?: string };
export const replay = {
  preview: (root: Snapshot, request: ReplayRequest) =>
    invoke<ReplayPreview>("preview_replay", { repoId: root.repoId, request }),
  change: (root: Snapshot, action: ReplayAction) =>
    invoke<void>("change_replay", {
      repoId: root.repoId,
      generation: root.generation,
      action,
    }),
};
