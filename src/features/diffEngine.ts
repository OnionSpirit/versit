import type { PatchDocument } from "../../generated/diff/diff.js";

type Engine = typeof PatchDocument;
let current: Engine | Promise<Engine | null> | null = null;

// Start loading after the window shell renders, once per WebView. The portable
// renderer remains available if a system WebView cannot initialize WebAssembly.
export function preloadDiffEngine() {
  current ??= import("../../generated/diff/diff.js")
    .then(async (engine) => {
      await engine.default();
      return (current = engine.PatchDocument);
    })
    .catch(() => null);
}
export function diffEngine() {
  return current;
}
