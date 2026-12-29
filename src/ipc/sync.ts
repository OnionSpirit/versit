import { invoke } from "@tauri-apps/api/core";
import type { Commit } from "./history";
import type { Snapshot } from "./repository";
export type Remote = {
  name: string;
  url: string;
  pushUrl: string;
  token: string;
  usable: boolean;
};
export type PushPreview = {
  remote: string;
  branch: string;
  url: string;
  head: string;
  previous: string | null;
  commits: Commit[];
  truncated: boolean;
  force: boolean;
  token: string;
  upToDate: boolean;
};
export type SyncRange = Pick<PushPreview, "commits" | "truncated"> & {
  ahead: number;
  behind: number;
};
export type SyncAction =
  | { kind: "add"; name: string; url: string }
  | { kind: "edit"; name: string; url: string; token: string }
  | { kind: "rename"; name: string; newName: string; token: string }
  | { kind: "remove"; name: string; token: string; confirmed: true }
  | { kind: "fetch"; remote: string; token: string }
  | {
      kind: "pull";
      remote: string;
      branch: string;
      token: string;
      head: string | null;
      strategy: "ffOnly" | "merge";
    }
  | {
      kind: "update";
      remote: string;
      branch: string;
      token: string;
      head: string;
      localBranch: string;
    }
  | {
      kind: "push";
      source?: string;
      force: boolean;
      lease: string | null;
      remote: string;
      branch: string;
      token: string;
      confirmed: true;
    };
export const sync = {
  range: (root: Snapshot, local: string, upstream: string, incoming: boolean) =>
    invoke<SyncRange>("sync_range", {
      repoId: root.repoId,
      generation: root.generation,
      local,
      upstream,
      incoming,
    }),
  list: (root: Snapshot) =>
    invoke<Remote[]>("list_remotes", { repoId: root.repoId }),
  preview: (
    root: Snapshot,
    remote: Remote,
    branch: string,
    operationId: string,
    force = false,
    source?: string,
  ) =>
    invoke<PushPreview>("preview_push", {
      repoId: root.repoId,
      generation: root.generation,
      remote: remote.name,
      branch,
      source,
      force,
      token: remote.token,
      operationId,
    }),
  change: (root: Snapshot, action: SyncAction, operationId: string) =>
    invoke<void>("change_sync", {
      repoId: root.repoId,
      generation: root.generation,
      action,
      operationId,
    }),
};
