import { invoke } from "@tauri-apps/api/core";

export const openConflictWindow = (repoId: string, fileId?: string) =>
  invoke<void>("open_conflict_window", { repoId, fileId });

export const conflictWindows = () =>
  invoke<import("../tabs").Tab[]>("conflict_windows");
export const requestConflictAbort = (
  repoId: string,
  generation: string,
  token: string,
) => invoke<void>("request_conflict_abort", { repoId, generation, token });
