import { defineConfig } from "vitest/config";

import { views } from "./scripts/views.mjs";
export default defineConfig({
  plugins: [views()],
  esbuild: { jsx: "automatic", jsxImportSource: "@ui" },
  server: {
    port: 1420,
    strictPort: true,
    host: "localhost",
    // Cargo replaces locked executables here while Tauri starts on Windows.
    watch: { ignored: ["**/target/**"] },
  },
  test: {
    setupFiles: ["./tests/setup-wasm.ts"],
    environment: "jsdom",
    css: { include: [/\.css\?raw/] },
  },
});
