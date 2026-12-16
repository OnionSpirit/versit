import { useEffect, useState } from "react";
import type { Entry } from "../../ipc/repository";
export type List = { id: string; name: string };
export type Model = {
  version: 1;
  lists: List[];
  active: string;
  paths: Record<string, string>;
};
const initial = (): Model => ({
  version: 1,
  lists: [{ id: "default", name: "Changes" }],
  active: "default",
  paths: {},
});
export const storageKey = (path: string) => "versit.changelists.v1:" + path;
function load(path: string): Model {
  try {
    const value = JSON.parse(
      localStorage.getItem(storageKey(path)) ?? "null",
    ) as Model | null;
    if (
      value?.version !== 1 ||
      !Array.isArray(value.lists) ||
      !value.lists.length ||
      value.lists.length > 100 ||
      !value.lists.some((l) => l.id === "default") ||
      value.lists.some(
        (l) => typeof l.id !== "string" || typeof l.name !== "string",
      ) ||
      !value.lists.some((l) => l.id === value.active) ||
      !value.paths ||
      typeof value.paths !== "object" ||
      Array.isArray(value.paths) ||
      Object.entries(value.paths).some(
        ([path, id]) =>
          !path ||
          typeof id !== "string" ||
          !value.lists.some((l) => l.id === id),
      )
    )
      return initial();
    return value;
  } catch {
    return initial();
  }
}
export function useLists(path: string, files: Entry[]) {
  const [model, setModel] = useState(() => load(path));
  useEffect(() => {
    setModel((prev) => {
      const paths: Record<string, string> = Object.assign(
        Object.create(null),
        prev.paths,
      );
      let changed = false;
      for (const file of files)
        if (file.xy !== "??" && !Object.hasOwn(paths, file.path)) {
          paths[file.path] =
            file.oldPath && Object.hasOwn(paths, file.oldPath)
              ? paths[file.oldPath]
              : prev.active;
          changed = true;
        }
      const tracked = new Set(
        files.filter((f) => f.xy !== "??").map((f) => f.path),
      );
      for (const path of Object.keys(paths))
        if (!tracked.has(path)) {
          delete paths[path];
          changed = true;
        }
      return changed ? { ...prev, paths } : prev;
    });
  }, [files]);
  useEffect(() => {
    try {
      localStorage.setItem(storageKey(path), JSON.stringify(model));
    } catch {
      /* Session remains usable without storage. */
    }
  }, [path, model]);
  return [model, setModel] as const;
}
