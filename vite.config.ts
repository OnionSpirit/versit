import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
export default defineConfig({
  plugins: [react()],
  server: {
    port: 1420,
    strictPort: true,
    host: "localhost",
    // Cargo replaces locked executables here while Tauri starts on Windows.
    watch: { ignored: ["**/target/**"] },
  },
  test: { environment: "jsdom", css: { include: [/\.css\?raw/] } },
});
