import { expect, it } from "vitest";
import { roundedDivider } from "./roundedDivider";

it("keeps the middle vertical while reversing only the rounded shoulders", () => {
  for (const height of [32, 41.5]) {
    const left = roundedDivider(56, height, 10, 1);
    const right = roundedDivider(56, height, 10, -1);
    expect(left.start).toBe(right.end);
    expect(left.end).toBe(right.start);
    // The incoming curve ends on the seam, followed by a vertical run.
    const middle = `Q56 0 56 10 V${height - 10}`;
    expect(left.down.startsWith(middle)).toBe(true);
    expect(right.down.startsWith(middle)).toBe(true);
    expect(left.up).toContain(`56 ${height - 10} V10`);
    expect(right.up).toContain(`56 ${height - 10} V10`);
  }
});
