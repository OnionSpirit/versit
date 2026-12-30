import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ScrollingLabel } from "./ScrollingLabel";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("marks only the clipped sides during manual scrolling and resets when the label fits", () => {
  let contentWidth = 300;
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(
    function (this: HTMLElement) {
      return this.classList.contains("scroll-viewport") ? 100 : 0;
    },
  );
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(
    function (this: HTMLElement) {
      return this.classList.contains("scroll-track") ? contentWidth : 0;
    },
  );
  const view = render(<ScrollingLabel>Long branch name</ScrollingLabel>);
  const clip = screen
    .getByText("Long branch name")
    .closest<HTMLElement>(".scroll-viewport")!;
  function edges() {
    return ["left", "right"].map((side) =>
      clip.style.getPropertyValue("--scroll-edge-" + side),
    );
  }
  expect(clip.dataset.overflow).toBe("true");
  expect(edges()).toEqual(["0", "1"]);
  clip.scrollLeft = 100;
  fireEvent.scroll(clip);
  expect(edges()).toEqual(["1", "1"]);
  expect(clip.style.getPropertyValue("--scroll-edge-offset")).toBe("100px");
  clip.scrollLeft = 200;
  fireEvent.scroll(clip);
  expect(edges()).toEqual(["1", "0"]);
  clip.scrollLeft = 0;
  fireEvent.scroll(clip);
  expect(edges()).toEqual(["0", "1"]);
  contentWidth = 50;
  view.rerender(<ScrollingLabel>Short</ScrollingLabel>);
  expect(clip.dataset.overflow).toBe("false");
  expect(edges()).toEqual(["0", "0"]);
});

it("creates inert edge copies only while an overflowing label is active", () => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(100);
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(280);
  const view = render(
    <button>
      <ScrollingLabel>Very long branch</ScrollingLabel>
    </button>,
  );
  const owner = screen.getByRole("button");
  const clip = owner.querySelector(".scroll-viewport")!;
  expect(clip.querySelectorAll(".scroll-edge")).toHaveLength(0);
  fireEvent.pointerEnter(owner);
  expect(clip.getAttribute("data-active")).toBe("true");
  expect(
    clip.querySelectorAll(".scroll-edge[aria-hidden=true][inert]"),
  ).toHaveLength(2);
  expect(screen.getByRole("button").getAttribute("aria-label")).toBeNull();
  fireEvent.pointerLeave(owner);
  expect(clip.querySelectorAll(".scroll-edge")).toHaveLength(0);
  view.unmount();
});
