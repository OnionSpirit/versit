import { readFileSync } from "node:fs";
import { StrictMode } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { initSync, PatchDocument } from "../generated/diff/diff.js";
import { diffEngine } from "../src/features/diffEngine";
import { PatchViewer } from "../src/features/PatchViewer";
import { parsePatch } from "../src/features/patch";

vi.mock("../src/features/diffEngine", () => ({ diffEngine: vi.fn() }));
// Vitest exposes a proxy for jsdom's window. Let web-sys recognize this
// proxy as a Window while keeping the real DOM and WebAssembly implementation.
beforeEach(() => {
  const BrowserWindow = Window;
  vi.stubGlobal(
    "Window",
    class extends BrowserWindow {
      static [Symbol.hasInstance](value: unknown) {
        return value === globalThis || value instanceof BrowserWindow;
      }
    },
  );
});
const wasm = new WebAssembly.Module(
  readFileSync("generated/diff/diff_bg.wasm"),
);
initSync({ module: wasm });
it("does not export a split marker derived from the Cargo install path", () => {
  for (const { name } of WebAssembly.Module.exports(wasm)) {
    if (name.startsWith("_WASM_SPLIT_MARKER_")) {
      expect(name).toBe("_WASM_SPLIT_MARKER_0000000000000000version");
    }
  }
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const example =
  "diff --git a/a b/a\n@@ -5,2 +6,3 @@\n context\n-old\n+new\n+<script>test</script>\n\\ No newline at end of file\n";
const props = {
  patch: example,
  path: "a",
  message: null,
  left: "HEAD",
  right: "Index",
};
it("uses the embedded WASM module and unmounts Leptos pages across layout and document changes", () => {
  vi.mocked(diffEngine).mockReturnValue(PatchDocument);
  const destroy = vi.spyOn(PatchDocument.prototype, "free");
  const toggle = vi.fn();
  const hunkSelection = { disabled: false, checked: () => false, toggle };
  const page = render(
    <StrictMode>
      <PatchViewer {...props} hunkSelection={hunkSelection} splitMode={true} />
    </StrictMode>,
  );
  expect(
    document.querySelectorAll("[data-renderer=leptos] .pair"),
  ).toHaveLength(4);
  expect(screen.getAllByText("context")).toHaveLength(2);
  expect(document.querySelector(".line.removed .number")?.textContent).toBe(
    "6",
  );
  expect(document.querySelector(".line.added .number")?.textContent).toBe("7");
  expect(document.querySelector("script")).toBeNull();
  expect(screen.getByText("<script>test</script>")).toBeTruthy();
  fireEvent.click(screen.getByLabelText("Include hunk 1"));
  expect(toggle).toHaveBeenCalledWith(0, 1, true);
  const previous = destroy.mock.calls.length;
  page.rerender(
    <StrictMode>
      <PatchViewer {...props} splitMode={false} />
    </StrictMode>,
  );
  expect(destroy.mock.calls).toHaveLength(previous);
  expect(
    document.querySelectorAll(".unified-hunk [data-renderer=leptos] .line"),
  ).toHaveLength(5);
  expect(screen.getByText("No newline at end of file")).toBeTruthy();
  page.rerender(
    <StrictMode>
      <PatchViewer
        {...props}
        patch={"@@ -0,0 +1 @@\n+replacement"}
        splitMode={false}
      />
    </StrictMode>,
  );
  expect(screen.queryByText("old")).toBeNull();
  expect(screen.getByText("replacement")).toBeTruthy();
  page.unmount();
  expect(destroy.mock.calls.length).toBe(previous + 2);
});
it("loads only the last requested patch if WASM startup was delayed", async () => {
  let resolve!: (engine: typeof PatchDocument) => void;
  vi.mocked(diffEngine).mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  const page = render(<PatchViewer {...props} splitMode={false} />);
  page.rerender(
    <PatchViewer
      {...props}
      patch={"@@ -0,0 +1 @@\n+latest"}
      splitMode={false}
    />,
  );
  await act(async () => resolve(PatchDocument));
  expect(screen.getByText("latest")).toBeTruthy();
  expect(screen.queryByText("old")).toBeNull();
});
it("agrees with the portable preview on hunk order, truncation and counts", () => {
  for (const patch of [
    example,
    example + example,
    "old mode 100644\nnew mode 100755\n",
    "@@ -1 +1 @@\n" + " context\n".repeat(13000) + "-a\n+b\n",
  ]) {
    for (const full of [true, false]) {
      const doc = new PatchDocument(patch, full);
      const summary = JSON.parse(doc.summary());
      const legacy = parsePatch(patch, full);
      expect(summary.hunks.map((h) => h.header)).toEqual(
        legacy.hunks.map((h) => h.header),
      );
      for (const field of ["add", "del", "truncated", "multiple"])
        expect(summary[field]).toBe(legacy[field]);
      doc.free();
    }
  }
});
it("keeps a working preview when the WebView cannot load WASM", async () => {
  vi.mocked(diffEngine).mockReturnValue(Promise.resolve(null));
  render(<PatchViewer {...props} splitMode={false} />);
  expect(await screen.findByText("old")).toBeTruthy();
  expect(document.querySelector("[data-renderer=leptos]")).toBeNull();
});
