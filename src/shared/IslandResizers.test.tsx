import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { IslandResizers } from "./IslandResizers";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function mountGrid(
  columns: number[],
  minColumns: number[],
  rows = [300],
  minRows: number[] = [],
) {
  const values = (sizes: number[]) => sizes.map((n) => n + "px").join(" ");
  const minima = (axis: string, sizes: number[]) =>
    Object.fromEntries(
      sizes.map((n, i) => ["--island-" + axis + "-" + (i + 1), n + "px"]),
    );
  const { container } = render(
    <section
      style={{
        display: "grid",
        gridTemplateColumns: values(columns),
        gridTemplateRows: values(rows),
        ...minima("col", minColumns),
        ...minima("row", minRows),
      }}
    >
      <IslandResizers />
    </section>,
  );
  return container.firstElementChild as HTMLElement;
}

it("resizes adjacent islands from the keyboard and resets their layout", () => {
  const grid = mountGrid([200, 400], [180, 240]);
  const separator = screen.getByRole("separator");
  expect(separator.getAttribute("aria-orientation")).toBe("vertical");
  fireEvent.keyDown(separator, { key: "ArrowRight" });
  expect(grid.style.gridTemplateColumns).toContain("220fr");
  expect(grid.style.gridTemplateColumns).toContain("380fr");
  fireEvent.doubleClick(separator);
  expect(grid.style.gridTemplateColumns).toBe("");
});

it("leaves a toolbar row alone even when its controls wrap", () => {
  mountGrid([400], [], [110, 400]);
  expect(screen.queryByRole("separator")).toBeNull();
});

it("respects unequal column limits and updates the neighbouring handle's range", () => {
  const grid = mountGrid([240, 310, 320], [200, 300, 220]);
  const [left, right] = screen.getAllByRole("separator");
  expect(left.getAttribute("aria-valuemin")).toBe("36");
  expect(left.getAttribute("aria-valuemax")).toBe("45");
  fireEvent.keyDown(left, { key: "ArrowRight" });
  expect(grid.style.gridTemplateColumns).toContain("250fr");
  expect(grid.style.gridTemplateColumns).toContain("300fr");
  expect(grid.style.gridTemplateColumns).toContain("320fr");
  expect(right.getAttribute("aria-valuenow")).toBe("48");
  expect(right.getAttribute("aria-valuemin")).toBe("48");
});

it.each([
  ["Home", "160fr", "340fr"],
  ["End", "280fr", "220fr"],
])("limits stacked rows with %s", (key, first, second) => {
  const grid = mountGrid([500], [], [200, 300], [160, 220]);
  const handle = screen.getByRole("separator");
  expect(handle.getAttribute("aria-orientation")).toBe("horizontal");
  fireEvent.keyDown(handle, { key });
  expect(grid.style.gridTemplateRows).toContain(first);
  expect(grid.style.gridTemplateRows).toContain(second);
  expect(grid.style.gridTemplateColumns).toBe("500px");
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
  const grid = mountGrid([240, 480, 320], [200, 300, 220]);
  fireEvent.keyDown(screen.getAllByRole("separator")[0], { key: "ArrowRight" });
  expect(grid.style.gridTemplateColumns).toContain("260fr");
  grid.style.setProperty("--island-layout", "stacked-log");
  act(remeasure);
  expect(grid.style.gridTemplateColumns).toBe("");
  expect(grid.style.gridTemplateRows).toBe("");
});
