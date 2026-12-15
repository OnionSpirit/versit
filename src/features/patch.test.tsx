import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { parsePatch, pairedLines } from "./patch";
import { PatchViewer } from "./PatchViewer";
afterEach(cleanup);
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
it("bounds oversized lines and marks the result", () => {
  const result = parsePatch("@@ -0,0 +1 @@\n+" + "a".repeat(9000));
  expect(result.truncated).toBe(true);
  expect(result.hunks[0].lines[0].text.length).toBeLessThan(8100);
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
  fireEvent.click(screen.getByLabelText("Единый diff"));
  expect(screen.getAllByText("same")).toHaveLength(1);
  expect(screen.getByText("Нет перевода строки в конце файла")).toBeTruthy();
  expect(screen.getByText("HEAD → Index")).toBeTruthy();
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
