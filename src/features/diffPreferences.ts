import { observe, viewState } from "@ui/bindings";

export type DiffDisplay = { split: boolean; full: boolean };
const key = "versit.diff-display.v1";
const changed = "versit-diff-display-changed";
const defaults: DiffDisplay = { split: true, full: false };
export function readDiffDisplay(fallback = defaults): DiffDisplay {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null");
    return {
      split: typeof value?.split === "boolean" ? value.split : fallback.split,
      full: typeof value?.full === "boolean" ? value.full : fallback.full,
    };
  } catch {
    return fallback;
  }
}
export function useDiffDisplay(initial?: DiffDisplay) {
  const [display, setDisplay] = viewState(() => readDiffDisplay(initial));
  observe(() => {
    const refresh = () => setDisplay(readDiffDisplay());
    const storage = (event: StorageEvent) => {
      if (event.key === key || event.key === null) refresh();
    };
    window.addEventListener(changed, refresh);
    window.addEventListener("storage", storage);
    return () => {
      window.removeEventListener(changed, refresh);
      window.removeEventListener("storage", storage);
    };
  }, []);
  function update(value: Partial<DiffDisplay>) {
    const next = { ...readDiffDisplay(display), ...value };
    setDisplay(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
      window.dispatchEvent(new Event(changed));
    } catch {
      // A denied settings store must not prevent switching the current viewer.
    }
  }
  return {
    ...display,
    setSplit: (split: boolean) => update({ split }),
    setFull: (full: boolean) => update({ full }),
  };
}
