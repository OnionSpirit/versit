import { expect, it } from "vitest";
import { tabDock } from "./tabDock";

it("extends the active tab to nearby frame corners and releases it after scrolling away", () => {
  const frame = new DOMRect(3, 0, 800, 42);
  const at = (x: number) => tabDock(frame, new DOMRect(x, 0, 220, 42));
  expect(at(3)).toEqual({ left: 0, right: null });
  expect(at(23)).toEqual({ left: -20, right: null });
  expect(at(24)).toEqual({ left: null, right: null });
  expect(at(130)).toEqual({ left: null, right: null });
  expect(at(563)).toEqual({ left: null, right: 240 });
  expect(at(625)).toEqual({ left: null, right: 178 });
  expect(at(-230)).toEqual({ left: null, right: null });
});
