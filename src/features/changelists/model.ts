import { observe, viewState } from "@ui/bindings";
import type { Entry } from "../../ipc/repository";
import { reconcilePaths } from "../changes/treeEngine";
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
  const [model, setModel] = viewState(() => load(path));
  observe(() => {
    setModel((prev) => {
      const paths = reconcilePaths(prev, files);
      const previous = Object.keys(prev.paths);
      const changed =
        previous.length !== Object.keys(paths).length ||
        previous.some((path) => prev.paths[path] !== paths[path]);
      return changed ? { ...prev, paths } : prev;
    });
  }, [files]);
  observe(() => {
    try {
      localStorage.setItem(storageKey(path), JSON.stringify(model));
    } catch {
      /* Session remains usable without storage. */
    }
  }, [path, model]);
  return [model, setModel] as const;
}
