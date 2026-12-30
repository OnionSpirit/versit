import { change_groups, select_commit } from "../../../generated/diff/diff.js";
import type { ChangedFile, Commit } from "../../ipc/history";
export type CommitContext = {
  sourceLabel?: string;
  commit?: Commit;
  repoId: string;
  repository: string;
  oid: string;
  parent: string | null;
  subject: string;
  files: ChangedFile[];
};
export type ChangeFile = ChangedFile & {
  key: string;
  sourceLabel?: string;
  commit?: Commit;
  repoId: string;
  repository: string;
  oid: string;
  parent: string | null;
};
export type ChangeGroup = { key: string; label: string; files: ChangeFile[] };
export function changeGroups(contexts: CommitContext[]): ChangeGroup[] {
  // Rust returns source indices, so commit metadata and file identity stay in
  // the existing store instead of being copied into every serialized row.
  const groups = JSON.parse(
    change_groups(
      JSON.stringify(
        contexts.map((context) => ({
          repoId: context.repoId,
          repository: context.repository,
          oid: context.oid,
          parent: context.parent,
          subject: context.subject,
          sourceLabel: context.sourceLabel,
          files: context.files.map(({ id, path, oldPath }) => [
            id,
            path,
            oldPath,
          ]),
        })),
      ),
    ),
  ) as { key: string; label: string; files: [number, number, string][] }[];
  return groups.map((group) => ({
    key: group.key,
    label: group.label,
    files: group.files.map(([contextIndex, fileIndex, key]) => {
      const context = contexts[contextIndex];
      return {
        ...context.files[fileIndex],
        key,
        sourceLabel: context.sourceLabel,
        commit: context.commit,
        repoId: context.repoId,
        repository: context.repository,
        oid: context.oid,
        parent: context.parent,
      };
    }),
  }));
}
export type CommitSelection = { keys: string[]; anchor: string };
export function selectCommit(
  previous: CommitSelection,
  key: string,
  order: string[],
  toggle: boolean,
  range: boolean,
): CommitSelection {
  return JSON.parse(
    select_commit(
      JSON.stringify(previous),
      key,
      JSON.stringify(order),
      toggle,
      range,
    ),
  ) as CommitSelection;
}
