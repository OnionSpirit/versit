import { updateCorners } from "./corners";
export const modes = ["dark", "light", "system"] as const;
export type Mode = (typeof modes)[number];
export const key = "versit.theme";
export function readMode(): Mode {
  try {
    const saved = localStorage.getItem(key);
    return modes.find((m) => m === saved) ?? "system";
  } catch {
    return "system";
  }
}
export function followTheme(mode: Mode) {
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  function update() {
    document.documentElement.dataset.theme =
      mode === "system" ? (media.matches ? "dark" : "light") : mode;
    updateCorners();
  }
  update();
  if (mode === "system") media.addEventListener("change", update);
  return () => media.removeEventListener("change", update);
}
export function selectMode(mode: Mode) {
  try {
    localStorage.setItem(key, mode);
  } catch {
    /* Private sessions keep the selection in memory. */
  }
}
