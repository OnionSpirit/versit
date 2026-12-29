import { afterEach, expect, it, vi } from "vitest";
import { placeCallout } from "./callout";

afterEach(() => vi.restoreAllMocks());
function elements(rect: DOMRect) {
  const source = document.createElement("span");
  const popup = document.createElement("span");
  vi.spyOn(source, "getBoundingClientRect").mockReturnValue(rect);
  vi.spyOn(popup, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 180, 90),
  );
  return { source, popup };
}
it("moves a callout above a source near the bottom edge", () => {
  const { source, popup } = elements(
    new DOMRect(100, innerHeight - 40, 100, 20),
  );
  placeCallout(source, popup);
  expect(popup.dataset.side).toBe("top");
  expect(parseFloat(popup.style.top) + 90).toBeLessThan(innerHeight - 40);
});
it("clamps the text and pointer independently near the right edge", () => {
  const { source, popup } = elements(new DOMRect(innerWidth - 60, 100, 40, 20));
  placeCallout(source, popup);
  expect(parseFloat(popup.style.left) + 180).toBeLessThanOrEqual(
    innerWidth - 12,
  );
  expect(
    parseFloat(popup.style.getPropertyValue("--callout-x")),
  ).toBeLessThanOrEqual(160);
});
