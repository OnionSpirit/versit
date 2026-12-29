import { invoke } from "@tauri-apps/api/core";
import type { Snapshot } from "./repository";
export type Part = {
  layer: "staged" | "unstaged";
  indices: number[];
  patch: string;
};
export type Selection = Record<string, "all" | Part>;
export type Drafts = {
  branch?: string | null;
  message: string;
  amend: string;
  head: string | null;
};
export type Info = {
  canCommit: boolean;
  reason: string | null;
  message: string;
  files: string[];
  published: boolean;
};
export type Preview = {
  mixed?: string[];
  token: string;
  patch: string;
  files: string[];
  published: boolean;
};
const context = (root: Snapshot) => ({
  repoId: root.repoId,
  head: root.head,
  branch: root.branch,
});
export const commits = {
  info: (root: Snapshot) => invoke<Info>("commit_info", context(root)),
  drafts: (root: Snapshot) =>
    invoke<Drafts>("commit_drafts", { repoId: root.repoId }),
  saveDrafts: (root: Snapshot, drafts: Drafts) =>
    invoke<void>("save_commit_drafts", { repoId: root.repoId, drafts }),
  preview: (
    root: Snapshot,
    selection: Selection,
    amend: boolean,
    message: string,
    localDraft = false,
  ) =>
    invoke<Preview>("preview_commit", {
      ...context(root),
      localDraft,
      generation: root.generation,
      selections: Object.entries(selection).map(([fileId, value]) => ({
        fileId,
        partial: value === "all" ? null : value,
      })),
      amend,
      message,
    }),
  create: (root: Snapshot, token: string) =>
    invoke<string>("create_commit", { repoId: root.repoId, token }),
};
