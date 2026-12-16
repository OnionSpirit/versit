import type { MergeState } from "./merge";
import { invoke, isTauri } from "@tauri-apps/api/core";
export type Choice = {
  id: string;
  path: string;
  nested: string[];
  warnings: string[];
};
export type Project = {
  branchRevision?: number;
  repoId: string;
  roots: Snapshot[];
  warnings: string[];
};
type Choices = { recent: Choice[]; startup: Choice | null };
export type Entry = {
  id: string;
  path: string;
  oldPath: string | null;
  xy: string;
};
export type Snapshot = {
  operation?: MergeState;
  repoId: string;
  generation: string;
  path: string;
  branch: string;
  head: string | null;
  files: Entry[];
};
export type Layer = "staged" | "unstaged" | "untracked";
export type Patch = {
  fingerprint?: string;
  patch: string;
  message: string | null;
};
export function errorText(error: unknown) {
  if (typeof error === "string") return error;
  return (
    (error as { message?: string })?.message ||
    "Не удалось выполнить операцию. Обновите список."
  );
}
export const repositories = {
  list: () =>
    isTauri()
      ? invoke<Choices>("repository_choices")
      : Promise.resolve({ recent: [], startup: null }),
  choose: (recentId: string | null) =>
    invoke<Choice | null>("choose_repository", { recentId }),
  open: (candidateId: string) =>
    invoke<Project>("open_repository", { candidateId }),
  refresh: (repoId: string) =>
    invoke<Project>("refresh_repository", { repoId }),
  snapshot: (repoId: string) => invoke<Project>("project_snapshot", { repoId }),
  close: (repoId: string) => invoke<void>("close_repository", { repoId }),
  diff: ({ repoId, generation }: Snapshot, fileId: string, layer: Layer) =>
    invoke<Patch>("read_diff", { repoId, generation, fileId, layer }),
};
