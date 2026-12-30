import { invoke } from "@tauri-apps/api/core";
import type { Snapshot } from "./repository";
export type PatchEntry = {
  id: string;
  name: string;
  created: number;
  bytes: number;
};
export type SavedPatch = Omit<PatchEntry, "bytes"> & { patch: string };
export type PatchPreview = {
  paths: string[];
  additions: number;
  deletions: number;
  token: string;
};
export type PatchSource = "workingTree" | "staged";
export const patches = {
  export: (root: Snapshot, name: string, patch: string) =>
    invoke<boolean>("export_patch", { repoId: root.repoId, name, patch }),
  list: (root: Snapshot) =>
    invoke<PatchEntry[]>("list_patches", { repoId: root.repoId }),
  read: (root: Snapshot, id: string) =>
    invoke<SavedPatch>("read_patch", { repoId: root.repoId, id }),
  save: (
    root: Snapshot,
    name: string,
    patch: string,
    id: string | null = null,
  ) =>
    invoke<SavedPatch>("save_patch", { repoId: root.repoId, id, name, patch }),
  delete: (root: Snapshot, id: string) =>
    invoke<void>("delete_patch", { repoId: root.repoId, id, confirmed: true }),
  create: (root: Snapshot, source: PatchSource) =>
    invoke<string>("create_patch", { repoId: root.repoId, source }),
  preview: (root: Snapshot, patch: string, reverse: boolean) =>
    invoke<PatchPreview>("preview_patch", {
      repoId: root.repoId,
      patch,
      reverse,
    }),
  apply: (root: Snapshot, patch: string, reverse: boolean, token: string) =>
    invoke<void>("apply_patch", {
      repoId: root.repoId,
      generation: root.generation,
      request: { patch, reverse, token, confirmed: true },
    }),
};
