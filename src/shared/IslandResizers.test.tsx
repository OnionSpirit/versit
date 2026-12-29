import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { IslandResizers } from "./IslandResizers";

afterEach(cleanup);
it("resizes adjacent islands from the keyboard and resets their layout", () => {
  const { container } = render(
    <section
      style={{
        display: "grid",
        gridTemplateColumns: "200px 400px",
        gridTemplateRows: "300px",
      }}
    >
      <div>Branches</div>
      <div>Commits</div>
      <IslandResizers />
    </section>,
  );
  const separator = screen.getByRole("separator");
  expect(separator.getAttribute("aria-orientation")).toBe("vertical");
  fireEvent.keyDown(separator, { key: "ArrowRight" });
  expect(container.firstElementChild?.getAttribute("style")).toContain("220fr");
  expect(container.firstElementChild?.getAttribute("style")).toContain("380fr");
  fireEvent.doubleClick(separator);
  expect(
    (container.firstElementChild as HTMLElement).style.gridTemplateColumns,
  ).toBe("");
});
it("does not offer resize handles for a single island or a short toolbar row", () => {
  render(
    <section
      style={{
        display: "grid",
        gridTemplateColumns: "400px",
        gridTemplateRows: "40px 400px",
      }}
    >
      <div>Tools</div>
      <div>Contents</div>
      <IslandResizers />
    </section>,
  );
  expect(screen.queryByRole("separator")).toBeNull();
});

it("releases custom widths when the layout changes to stacked islands", () => {
  let remeasure = () => {};
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        remeasure = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  try {
    const { container } = render(
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "240px 480px 320px",
          gridTemplateRows: "520px",
        }}
      >
        <IslandResizers />
      </div>,
    );
    const grid = container.firstElementChild as HTMLElement;
    fireEvent.keyDown(screen.getAllByRole("separator")[0], {
      key: "ArrowRight",
    });
    expect(grid.style.gridTemplateColumns).toContain("260fr");
    grid.style.setProperty("--island-layout", "stacked-log");
    act(remeasure);
    expect(grid.style.gridTemplateColumns).toBe("");
    expect(grid.style.gridTemplateRows).toBe("");
  } finally {
    vi.unstubAllGlobals();
  }
});
