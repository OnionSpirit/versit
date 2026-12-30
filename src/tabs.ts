import { afterLayout, viewState } from "@ui/bindings";
import { isTauri, invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

export type Tab = {
  id: string;
  projectId: string;
  title: string;
  kind: "project" | "log" | "file" | "diff" | "conflict";
  repoId?: string;
  path?: string;
  oid?: string;
};
export type Floating = { tab: Tab; state: Record<string, unknown> };
export const detached =
  isTauri() && /^(tab|diff|conflict)-/.test(getCurrentWindow().label);
const cache = new Map<string, Record<string, unknown>>();
export function takeState(id: string) {
  return cache.get(id) ?? {};
}
export function restoreState({ tab, state }: Floating) {
  cache.set(tab.id, state);
}
export function forgetState(id: string) {
  cache.delete(id);
}
let revision = 0;
let latest: Promise<unknown> = Promise.resolve();
export function flushTab() {
  return latest;
}
export function useTabState<T>(tabId: string | null, key: string, initial: T) {
  const [value, setValue] = viewState<T>(() => {
    if (tabId === null) return initial;
    const state = takeState(tabId);
    return Object.hasOwn(state, key) ? (state[key] as T) : initial;
  });
  afterLayout(() => {
    if (tabId === null) return;
    const state = { ...takeState(tabId), [key]: value };
    cache.set(tabId, state);
    if (detached)
      latest = invoke("save_window_state", { state, revision: ++revision });
  }, [tabId, key, value]);
  return [value, setValue] as const;
}
