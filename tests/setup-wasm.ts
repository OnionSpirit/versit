import { readFileSync } from "node:fs";
import { initSync } from "../generated/diff/diff.js";

// In Vitest the global object is a proxy for the jsdom window.
if (typeof Window !== "undefined" && !(globalThis instanceof Window)) {
  const DomWindow = Window;
  Object.defineProperty(globalThis, "Window", {
    configurable: true,
    value: class extends DomWindow {
      static [Symbol.hasInstance](value: unknown) {
        return value === globalThis || value instanceof DomWindow;
      }
    },
  });
}
initSync({ module: readFileSync("generated/diff/diff_bg.wasm") });
