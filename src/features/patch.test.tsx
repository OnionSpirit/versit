import { afterEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { parsePatch, pairedLines } from "./patch";
import { PatchViewer } from "./PatchViewer";
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const patch = [
  "diff --git a/test b/test",
  "--- a/test",
  "+++ b/test",
  "@@ -10,2 +10,3 @@ method",
  " same",
  "-old",
  "+new",
  "+extra",
  "@@ -100 +101 @@",
  "-last",
  "+end",
  "\\ No newline at end of file",
  "",
].join("\n");
it("tracks multiple hunk coordinates and counts only content changes", () => {
  const result = parsePatch(patch);
  expect([result.add, result.del]).toEqual([3, 2]);
  expect(result.hunks[1].lines.map((l) => [l.oldNumber, l.newNumber])).toEqual([
    [100, null],
    [null, 101],
    [null, null],
  ]);
  expect(
    pairedLines(result.hunks[0].lines).map((pair) =>
      pair.map((l) => l?.text ?? null),
    ),
  ).toEqual([
    ["same", "same"],
    ["old", "new"],
    [null, "extra"],
  ]);
});
it("handles an empty side and metadata-only changes", () => {
  const result = parsePatch("@@ -0,0 +1 @@\n+hello\n");
  expect(result.hunks[0].lines[0].newNumber).toBe(1);
  expect(result.hunks[0].lines[0].oldNumber).toBeNull();
  expect(parsePatch("old mode 100644\nnew mode 100755").hunks).toHaveLength(0);
});
it("preserves long accepted lines without discarding their tail", () => {
  const patch = "@@ -0,0 +1 @@\n+" + "a".repeat(9000);
  expect(parsePatch(patch).truncated).toBe(true);
  const result = parsePatch(patch, true);
  expect(result.truncated).toBe(false);
  expect(result.hunks[0].lines[0].text).toBe("a".repeat(9000));
});
it("switches unified and split views without losing no-newline notes", () => {
  render(
    <PatchViewer
      patch={patch}
      path="test"
      message={null}
      left="HEAD"
      right="Index"
    />,
  );
  expect(screen.getAllByText("same")).toHaveLength(2);
  fireEvent.click(screen.getByLabelText("Unified diff"));
  expect(screen.getAllByText("same")).toHaveLength(1);
  expect(screen.getByText("No newline at end of file")).toBeTruthy();
  expect(screen.getByText("HEAD → Index")).toBeTruthy();
});
it("frames each hunk only in changes-only unified diffs", () => {
  const props = {
    patch,
    path: "test",
    message: null,
    left: "HEAD",
    right: "Index",
  };
  const { container, rerender } = render(
    <PatchViewer {...props} splitMode={false} />,
  );
  const headers = () =>
    container.querySelectorAll(".unified-hunk > .patch-hunk");
  expect(headers()).toHaveLength(2);
  expect(
    container.querySelectorAll(
      ".unified-hunk > .patch-hunk + :last-child > .line:last-child",
    ),
  ).toHaveLength(2);
  expect(headers()[1].textContent).toBe("@@ -100 +101 @@");
  rerender(<PatchViewer {...props} splitMode={false} fullContext />);
  expect(headers()).toHaveLength(0);
  rerender(<PatchViewer {...props} splitMode />);
  expect(headers()).toHaveLength(0);
});
it("displays binary and status messages as plain text", () => {
  render(
    <PatchViewer
      patch="Binary files a/test and b/test differ"
      path="<script>"
      message="Binary"
      left="HEAD"
      right="Index"
    />,
  );
  expect(screen.getByText("Binary")).toBeTruthy();
  expect(
    screen.getByText("Binary files a/test and b/test differ"),
  ).toBeTruthy();
  expect(document.querySelector("script")).toBeNull();
});
it("separates file headers when Git emits several deltas", () => {
  const parsed = parsePatch(
    patch +
      "diff --git a/two b/two\n--- a/two\n+++ b/two\n@@ -1 +1 @@\n-a\n+b\n",
  );
  expect(parsed.multiple).toBe(true);
  expect([parsed.add, parsed.del]).toEqual([4, 3]);
  expect(parsed.hunks.at(-1)?.fileHeader).toContain("b/two");
});
it("keeps changes after a long full-file context", () => {
  const context = Array.from({ length: 13000 }, (_, i) => " line " + i).join(
    "\n",
  );
  const patch = "@@ -1,13001 +1,13001 @@\n" + context + "\n-before\n+after\n";
  expect(parsePatch(patch).truncated).toBe(true);
  const result = parsePatch(patch, true);
  expect(result.truncated).toBe(false);
  expect([result.add, result.del]).toEqual([1, 1]);
  expect(result.hunks[0].lines.at(-1)?.text).toBe("after");
});
it("renders additions and removals throughout expanded context in either layout", () => {
  const full =
    "@@ -1,5 +1,5 @@\n first\n-second\n+replacement\n middle\n-fourth\n+new fourth\n last\n";
  render(
    <PatchViewer
      fullContext
      patch={full}
      path="full.txt"
      message={null}
      left="Before"
      right="After"
    />,
  );
  for (const text of ["second", "replacement", "fourth", "new fourth"]) {
    expect(screen.getByText(text)).toBeTruthy();
  }
  expect(document.querySelectorAll(".removed")).toHaveLength(2);
  expect(document.querySelectorAll(".added")).toHaveLength(2);
  fireEvent.click(screen.getByLabelText("Unified diff"));
  expect(document.querySelectorAll(".removed")).toHaveLength(2);
  expect(document.querySelectorAll(".added")).toHaveLength(2);
  expect(screen.getAllByText("last")).toHaveLength(1);
});

it("mounts nearby blocks while retaining access to the last full-file change", () => {
  const observed: { callback: IntersectionObserverCallback; node: Element }[] =
    [];
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(private callback: IntersectionObserverCallback) {}
      observe(node: Element) {
        observed.push({ callback: this.callback, node });
      }
      disconnect() {}
    },
  );
  const full =
    "@@ -1,13001 +1,13001 @@\n" +
    Array.from({ length: 13000 }, (_, i) => " line " + i).join("\n") +
    "\n-before\n+after\n";
  render(
    <PatchViewer
      fullContext
      patch={full}
      path="full.txt"
      message={null}
      left="Before"
      right="After"
    />,
  );
  expect(document.querySelectorAll(".line")).toHaveLength(0);
  const last = observed.at(-1)!;
  act(() =>
    last.callback(
      [
        {
          isIntersecting: true,
          target: last.node,
        } as IntersectionObserverEntry,
      ],
      {} as IntersectionObserver,
    ),
  );
  expect(screen.getByText("before")).toBeTruthy();
  expect(screen.getByText("after")).toBeTruthy();
  expect(document.querySelectorAll(".line").length).toBeLessThan(401);
  act(() =>
    last.callback(
      [
        {
          isIntersecting: false,
          target: last.node,
        } as IntersectionObserverEntry,
      ],
      {} as IntersectionObserver,
    ),
  );
  expect(document.querySelectorAll(".line")).toHaveLength(0);
});
