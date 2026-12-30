import { patchRead } from "./patchTransport";
import type { MergeState } from "./merge";
import { invoke, isTauri } from "@tauri-apps/api/core";
export type Choice = {
  id: string;
  path: string;
  trusted?: boolean;
  remembered?: boolean;
  openProjectId?: string | null;
  nested: string[];
  warnings: string[];
};
export type RepositoryMetadata = {
  repoId: string;
  path: string;
  isRoot: boolean;
  tracked: boolean;
  available: boolean;
};
export type Project = {
  repositories?: RepositoryMetadata[];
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
    "Operation failed. Refresh the list and try again."
  );
}
export const repositories = {
  list: () =>
    isTauri()
      ? invoke<Choices>("repository_choices")
      : Promise.resolve({ recent: [], startup: null }),
  choose: (recentId: string | null) =>
    invoke<Choice | null>("choose_repository", { recentId }),
  open: (candidateId: string, remember = false, confirmed = true) =>
    invoke<Project>("open_repository", { candidateId, remember, confirmed }),
  setTracking: (
    projectId: string,
    repoIds: string[],
    tracked: boolean,
    expectedRevision: number,
  ) =>
    invoke<Project>("set_repository_tracking", {
      projectId,
      repoIds,
      tracked,
      expectedRevision,
    }),
  revokeTrust: (recentId: string) =>
    invoke<void>("revoke_repository_trust", { recentId }),
  openNew: (candidateId: string) =>
    invoke<void>("open_repository_instance", { candidateId }),
  refresh: (repoId: string) =>
    invoke<Project>("refresh_repository", { repoId }),
  snapshot: (repoId: string) => invoke<Project>("project_snapshot", { repoId }),
  close: (repoId: string) => invoke<void>("close_repository", { repoId }),
  diff: (
    { repoId, generation }: Pick<Snapshot, "repoId" | "generation">,
    fileId: string,
    layer: Layer,
    full = false,
  ) => patchRead("read_diff", { repoId, generation, fileId, layer, full }),
};
