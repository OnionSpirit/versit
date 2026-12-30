import { observe, viewState } from "@ui/bindings";
import type { Branch } from "../ipc/history";
export type BranchPreferences = Record<
  string,
  { favorites: string[]; recent: string[] }
>;
export const preferencesKey = "versit.branch-menu.v1";
export function readPreferences(): BranchPreferences {
  try {
    const parsed: unknown = JSON.parse(
      localStorage.getItem(preferencesKey) ?? "{}",
    );
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      return {};
    return Object.fromEntries(
      Object.entries(parsed).flatMap(([path, value]) => {
        if (!value || typeof value !== "object") return [];
        const entry = value as { favorites?: unknown; recent?: unknown };
        if (!Array.isArray(entry.favorites) || !Array.isArray(entry.recent))
          return [];
        return [
          [
            path,
            {
              favorites: entry.favorites.filter(
                (ref): ref is string => typeof ref === "string",
              ),
              recent: entry.recent
                .filter((ref): ref is string => typeof ref === "string")
                .slice(0, 5),
            },
          ],
        ];
      }),
    );
  } catch {
    return {};
  }
}

const updated = "versit-branch-preferences";
type Root = { repoId: string; path: string };
export function useBranchPreferences() {
  const [values, setValues] = viewState(readPreferences);
  observe(() => {
    function storage(event: StorageEvent) {
      if (event.key === preferencesKey || event.key === null)
        setValues(readPreferences());
    }
    function update(event: Event) {
      setValues((event as CustomEvent<BranchPreferences>).detail);
    }
    window.addEventListener("storage", storage);
    window.addEventListener(updated, update);
    return () => {
      window.removeEventListener("storage", storage);
      window.removeEventListener(updated, update);
    };
  }, []);
  return values;
}
export function writePreferences(values: BranchPreferences) {
  try {
    localStorage.setItem(preferencesKey, JSON.stringify(values));
  } catch {
    // Keep the open views in sync when persistent storage is unavailable.
  }
  window.dispatchEvent(new CustomEvent(updated, { detail: values }));
}
export function savedFor(values: BranchPreferences, root: Root, roots: Root[]) {
  const legacy =
    !root.path.includes("�") &&
    roots.filter((item) => item.path === root.path).length === 1;
  return (
    values["repo:" + root.repoId] ??
    (legacy ? values[root.path] : undefined) ?? { favorites: [], recent: [] }
  );
}
export function savedBranches(
  saved: BranchPreferences[string],
  branches: Branch[],
) {
  return {
    recent: saved.recent.flatMap((ref) =>
      branches.filter((branch) => branch.refName === ref),
    ),
    favorites: branches.filter((branch) =>
      saved.favorites.includes(branch.refName),
    ),
  };
}
