import { commitPatchRead, patchRead } from "./patchTransport";
import { invoke } from "@tauri-apps/api/core";
import type { Snapshot } from "./repository";
export type Branch = {
  name: string;
  refName: string;
  oid: string;
  kind: "local" | "remote" | "tag";
  current: boolean;
  readOnly?: boolean;
  upstream?: string | null;
  worktree?: string | null;
};
export type Commit = {
  oid: string;
  parents: string[];
  author: string;
  email: string;
  timestamp: number;
  subject: string;
  refs: string[];
  matchedPath?: string | null;
};
export type Query = {
  branch: string;
  search: string;
  author: string;
  since: string;
  until: string;
  path: string;
  skip: number;
  cursor?: string;
};
export type LogPage = { cursor?: string; commits: Commit[]; hasMore: boolean };
export type ChangedFile = {
  id: string;
  path: string;
  oldPath: string | null;
  status: string;
};
export type Details = { message: string; files: ChangedFile[] };
export type BranchAction =
  | { kind: "create"; name: string; oid: string; switch: boolean }
  | { kind: "switch"; name: string; oid: string }
  | { kind: "checkoutRemote"; name: string; oid: string; remoteRef: string }
  | { kind: "rename"; name: string; oid: string; newName: string }
  | { kind: "delete"; name: string; oid: string }
  | {
      kind: "track";
      name: string;
      oid: string;
      upstream: string | null;
      upstreamOid: string | null;
    };
export type Comparison = { base: string; tip: string; mergeBase: string };
export const history = {
  knownBranches: (projectId: string, repoId: string) =>
    invoke<{ root: Snapshot; branches: Branch[] }>("known_branches", {
      projectId,
      repoId,
    }),
  changeKnownBranch: (
    projectId: string,
    repoId: string,
    generation: string,
    head: string | null,
    branch: string,
    action: BranchAction,
  ) =>
    invoke<void>("change_known_branch", {
      projectId,
      repoId,
      generation,
      request: { head, branch, action },
    }),
  compareKnownBranches: (
    projectId: string,
    repoId: string,
    generation: string,
    base: string,
    tip: string,
  ) =>
    invoke<Comparison & { files: ChangedFile[] }>("compare_known_branches", {
      projectId,
      repoId,
      generation,
      base,
      tip,
    }),
  knownBranchDiff: (
    projectId: string,
    repoId: string,
    generation: string,
    baseRef: string,
    tipRef: string,
    baseOid: string,
    tipOid: string,
    fileId: string,
  ) =>
    patchRead("known_branch_diff", {
      projectId,
      repoId,
      generation,
      request: { baseRef, tipRef, baseOid, tipOid, fileId },
    }),
  changeBranch: (
    repoId: string,
    generation: string,
    head: string | null,
    branch: string,
    action: BranchAction,
  ) =>
    invoke<void>("change_branch", {
      repoId,
      generation,
      request: { head, branch, action },
    }),
  compareBranches: (repoId: string, base: string, tip: string) =>
    invoke<Comparison>("compare_branches", { repoId, base, tip }),
  branches: (repoId: string) => invoke<Branch[]>("list_branches", { repoId }),
  containing: (repoId: string, contains: string) =>
    invoke<Branch[]>("list_branches", { repoId, contains }),
  log: (repoId: string, query: Query) =>
    invoke<LogPage>("git_log", { repoId, query }),
  details: (repoId: string, oid: string, parent: string | null) =>
    invoke<Details>("commit_details", { repoId, oid, parent }),
  version: (
    repoId: string,
    oid: string,
    parent: string | null,
    fileId: string,
  ) => invoke<string>("file_version", { repoId, oid, parent, fileId }),
  diff: (
    repoId: string,
    oid: string,
    parent: string | null,
    fileId: string,
    full = false,
  ) => commitPatchRead({ repoId, oid, parent, fileId, full }),
};
