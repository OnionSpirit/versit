import { invoke } from "@tauri-apps/api/core";

export const openConflictWindow = (repoId: string, fileId?: string) =>
  invoke<void>("open_conflict_window", { repoId, fileId });
