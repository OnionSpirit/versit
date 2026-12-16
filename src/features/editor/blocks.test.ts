import { it, expect } from "vitest";
import { blocks } from "./blocks";
it("applies a single diff3 block without touching previous manual edits or the other block", () => {
  const a =
    "<<<<<<< HEAD\nours\n||||||| base\nbase\n=======\ntheirs\n>>>>>>> topic\n";
  const b = "<<<<<<< HEAD\n=======\nnew\n>>>>>>> topic";
  const text = "manual\n" + a + "kept\n" + b;
  const [first, second] = blocks(text);
  expect(first.ours).toBe("ours\n");
  expect(first.theirs).toBe("theirs\n");
  expect(second.ours).toBe("");
  expect(text.slice(0, first.from) + first.theirs + text.slice(first.to)).toBe(
    "manual\ntheirs\nkept\n" + b,
  );
  expect(second.to).toBe(text.length);
});
it("leaves incomplete or nested markers for manual editing", () => {
  for (const text of [
    "<<<<<<< HEAD\nmanual",
    "<<<<<<< HEAD\n<<<<<<< nested\n=======\n>>>>>>> topic\n",
  ])
    expect(blocks(text)).toEqual([]);
});
