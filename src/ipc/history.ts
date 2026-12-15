import { invoke } from "@tauri-apps/api/core";
import type { Patch } from "./repository";
export type Branch = {
  name: string;
  refName: string;
  oid: string;
  kind: "local" | "remote" | "tag";
  current: boolean;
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
export const history = {
  branches: (repoId: string) => invoke<Branch[]>("list_branches", { repoId }),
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
  diff: (repoId: string, oid: string, parent: string | null, fileId: string) =>
    invoke<Patch>("commit_diff", { repoId, oid, parent, fileId }),
};
