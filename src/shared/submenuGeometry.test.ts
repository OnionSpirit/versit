import { expect, it } from "vitest";
import { inSubmenuRegion, submenuPlacement } from "./submenuGeometry";

it("protects the triangular corridor in all four directions throughout the menu lifetime", () => {
  const source = { left: 100, right: 200, top: 100, bottom: 130 };
  for (const right of [true, false]) {
    for (const down of [true, false]) {
      const menu = {
        left: right ? 220 : -120,
        right: right ? 420 : 80,
        top: down ? 100 : -100,
        bottom: down ? 330 : 130,
      };
      const point = { x: right ? 190 : 110, y: down ? 140 : 90 };
      expect(inSubmenuRegion(point, source, menu, 0)).toBe(true);
      expect(
        inSubmenuRegion({ x: menu.left + 5, y: menu.top + 5 }, source, menu, 0),
      ).toBe(true);
      expect(inSubmenuRegion(point, source, menu, 0)).toBe(true);
      expect(inSubmenuRegion({ x: 500, y: 500 }, source, menu)).toBe(false);
    }
  }
});
it("extends the logical menu rectangle by one row height on every side", () => {
  const source = { left: 0, right: 80, top: 100, bottom: 130 };
  const menu = { left: 150, right: 250, top: 200, bottom: 300 };
  for (const point of [
    { x: 120, y: 290 },
    { x: 280, y: 250 },
    { x: 200, y: 170 },
    { x: 200, y: 330 },
  ])
    expect(inSubmenuRegion(point, source, menu, 30)).toBe(true);
  for (const point of [
    { x: 119, y: 290 },
    { x: 281, y: 250 },
    { x: 200, y: 169 },
    { x: 200, y: 331 },
  ])
    expect(inSubmenuRegion(point, source, menu, 30)).toBe(false);
});
it("flips horizontally and vertically at viewport boundaries", () => {
  expect(
    submenuPlacement(
      { left: 500, right: 600, top: 400, bottom: 430 },
      { left: 0, right: 200, top: 0, bottom: 300 },
      640,
      480,
    ),
  ).toEqual({ left: 294, top: 130 });
});

it("uses the standard row height even for a shorter source", () => {
  const source = { left: 0, right: 40, top: 0, bottom: 20 };
  const menu = { left: 150, right: 250, top: 150, bottom: 250 };
  expect(inSubmenuRegion({ x: 110, y: 200 }, source, menu)).toBe(true);
  expect(inSubmenuRegion({ x: 109, y: 200 }, source, menu)).toBe(false);
});
