import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { FooterTabShape } from "./FooterTabShape";
import { tabDock } from "./tabDock";

afterEach(() => {
  cleanup();
  document.documentElement.style.removeProperty("--radius-medium");
});

it("uses the common radius for both footer arcs and their docking threshold", () => {
  document.documentElement.style.setProperty("--radius-medium", "6px");
  const { container } = render(
    <FooterTabShape
      dock={{ left: 0, right: 220 }}
      index={0}
      selected={0}
      last
    />,
  );
  expect(
    container.querySelector(".footer-tab-outline")?.getAttribute("d"),
  ).toBe("M0.5 0 V35.5 A6 6 0 0 0 6.5 41.5 H213.5 A6 6 0 0 0 219.5 35.5 V0");
  const frame = new DOMRect(3, 0, 800, 42);
  expect(tabDock(frame, new DOMRect(15, 0, 220, 42)).left).toBe(-12);
  expect(tabDock(frame, new DOMRect(16, 0, 220, 42)).left).toBeNull();
});
