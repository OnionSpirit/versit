import { repositoryName } from "../../repositoryView";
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
  const multipleRepos = new Set(contexts.map((item) => item.repoId)).size > 1;
  const groups = contexts.map((context) => ({
    key: `${context.repoId}/${context.oid}/${context.parent ?? ""}`,
    label:
      (multipleRepos ? repositoryName(context.repository) + " · " : "") +
      [context.sourceLabel, context.oid.slice(0, 8), context.subject]
        .filter(Boolean)
        .join(" · "),
    files: context.files.map((file) => ({
      ...file,
      key: JSON.stringify([
        context.repoId,
        context.oid,
        context.parent,
        file.id,
      ]),
      sourceLabel: context.sourceLabel,
      commit: context.commit,
      repoId: context.repoId,
      repository: context.repository,
      oid: context.oid,
      parent: context.parent,
    })),
  }));
  const seen = new Map<string, number>();
  let conflict = false;
  groups.forEach((group, index) => {
    for (const file of group.files) {
      for (const path of [file.path, file.oldPath]) {
        if (!path) continue;
        const key = JSON.stringify([file.repoId, path]);
        if (seen.has(key) && seen.get(key) !== index) conflict = true;
        seen.set(key, index);
      }
    }
  });
  return conflict
    ? groups
    : [
        {
          key: "combined",
          label: "Changes",
          files: groups.flatMap((group) => group.files),
        },
      ];
}
export type CommitSelection = { keys: string[]; anchor: string };
export function selectCommit(
  previous: CommitSelection,
  key: string,
  order: string[],
  toggle: boolean,
  range: boolean,
): CommitSelection {
  const from = order.indexOf(previous.anchor),
    to = order.indexOf(key);
  if (range && from >= 0 && to >= 0) {
    const keys = order.slice(Math.min(from, to), Math.max(from, to) + 1);
    return {
      keys: toggle ? [...new Set([...previous.keys, ...keys])] : keys,
      anchor: previous.anchor,
    };
  }
  return {
    keys: toggle
      ? previous.keys.includes(key)
        ? previous.keys.filter((item) => item !== key)
        : [...previous.keys, key]
      : [key],
    anchor: key,
  };
}
