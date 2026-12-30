import {
  change_tree_packed,
  changelist_groups,
  reconcile_changelists,
} from "../../../generated/diff/diff.js";
import type { ChangeFile } from "./model";
import { repositoryName } from "../../repositoryView";
import type { Entry } from "../../ipc/repository";
import type { Model } from "../changelists/model";
import type { Selection } from "../changelists/Changelists";

export type TreeNode = {
  folders: { name: string; node: number }[];
  files: number[];
};
export type ChangeTree = {
  nodes: TreeNode[];
  repositories: {
    repoId: string;
    name: string;
    repository: string;
    root: number;
  }[];
  names: string[];
  order: number[];
};
const layouts = new WeakMap<ChangeFile[], ChangeTree>();
const compareNames = (a: string, b: string) => a.localeCompare(b);
export function changeTree(files: ChangeFile[]): ChangeTree {
  let layout = layouts.get(files);
  if (!layout) {
    const paths = new Array<string>(files.length);
    const repositories = new Array<string>(files.length);
    for (let i = 0; i < files.length; i++) {
      paths[i] = files[i].path;
      repositories[i] = files[i].repoId;
    }
    const packed = change_tree_packed(
      paths.join("\0"),
      repositories.join("\0"),
      files.length,
      compareNames,
    );
    const nodeCount = packed[0],
      repositoryCount = packed[1],
      fileCount = packed[2];
    const childBase = 3 + nodeCount * 7;
    const fileBase = childBase + nodeCount - repositoryCount;
    const repositoryBase = fileBase + fileCount;
    const nameBase = repositoryBase + repositoryCount * 2;
    const orderBase = nameBase + fileCount;
    const nodes = new Array<TreeNode>(nodeCount);
    for (let i = 0; i < nodeCount; i++) {
      const at = 3 + i * 7;
      const folders = new Array<{ name: string; node: number }>(packed[at + 1]);
      for (let j = 0; j < folders.length; j++) {
        const child = packed[childBase + packed[at] + j];
        const source = 3 + child * 7;
        folders[j] = {
          name: files[packed[source + 4]].path.slice(
            packed[source + 5],
            packed[source + 6],
          ),
          node: child,
        };
      }
      const start = fileBase + packed[at + 2],
        count = packed[at + 3];
      // Single-file directories are common. Avoid an intermediate typed view
      // and Array.from allocation for every leaf of a wide tree.
      const indices =
        count === 1
          ? [packed[start]]
          : count === 0
            ? []
            : Array.from(packed.subarray(start, start + count));
      nodes[i] = { folders, files: indices };
    }
    const roots = new Array<ChangeTree["repositories"][number]>(
      repositoryCount,
    );
    for (let i = 0; i < repositoryCount; i++) {
      const at = repositoryBase + i * 2;
      const file = files[packed[at]];
      roots[i] = {
        repoId: file.repoId,
        repository: file.repository,
        name: repositoryName(file.repository),
        root: packed[at + 1],
      };
    }
    layout = {
      nodes,
      repositories: roots,
      names: files.map((file, i) => file.path.slice(packed[nameBase + i])),
      order: Array.from(packed.subarray(orderBase)),
    };
    layouts.set(files, layout);
  }
  return layout;
}
export type WorkingGroup = {
  files: number[];
  eligible: string[];
  count: number;
  all: boolean;
};
export function workingGroups(
  files: Entry[],
  model: Model,
  selections: Record<string, Selection>,
): WorkingGroup[] {
  return JSON.parse(
    changelist_groups(
      JSON.stringify({
        files: files.map(({ id, path, xy }) => [id, path, xy]),
        lists: model.lists.map(({ id }) => id),
        active: model.active,
        paths: model.paths,
        selected: Object.fromEntries(
          Object.entries(selections).map(([id, value]) => [
            id,
            value === "all" ? 1 : 2,
          ]),
        ),
      }),
    ),
  );
}
export function reconcilePaths(model: Model, files: Entry[]) {
  return JSON.parse(
    reconcile_changelists(
      JSON.stringify(model.paths),
      model.active,
      JSON.stringify(files.map(({ path, oldPath, xy }) => [path, oldPath, xy])),
    ),
  ) as Record<string, string>;
}
