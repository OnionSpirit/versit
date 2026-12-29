import { act, cleanup, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, expect, it, vi } from "vitest";
import {
  VirtualCommitGaps,
  virtualCommitWindow,
  useVirtualCommitWindow,
} from "./VirtualCommitGaps";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("covers a tall viewport and clamps the rendered range to loaded commits", () => {
  expect(virtualCommitWindow(3000, 34000, 2040, 8)).toEqual({
    start: 992,
    end: 1068,
  });
  expect(virtualCommitWindow(12, 34000, 2040, 8)).toEqual({
    start: 12,
    end: 12,
  });
  expect(virtualCommitWindow(0, 0, 600, 8)).toEqual({ start: 0, end: 0 });
});

it("fills only the unrendered ranges without adding text, focus targets or row height", () => {
  const view = render(
    <VirtualCommitGaps
      count={2000}
      start={300}
      end={370}
      viewportHeight={600}
    />,
  );
  expect(screen.queryAllByRole("button")).toHaveLength(0);
  expect(view.container.textContent).toBe("");
  const gaps = [
    ...view.container.querySelectorAll<HTMLElement>(".virtual-commit-gap"),
  ];
  expect(gaps).toHaveLength(2);
  expect(gaps.map((gap) => [gap.style.top, gap.style.height])).toEqual([
    ["0px", "10200px"],
    ["12580px", "55420px"],
  ]);
  expect(gaps.every((gap) => gap.getAttribute("aria-hidden") === "true")).toBe(
    true,
  );
  view.rerender(
    <VirtualCommitGaps count={2000} start={0} end={70} viewportHeight={600} />,
  );
  expect(view.container.querySelector('[data-gap="before"]')).toBeNull();
  view.rerender(
    <VirtualCommitGaps count={30} start={0} end={30} viewportHeight={600} />,
  );
  expect(view.container.querySelector(".virtual-commit-gap")).toBeNull();
});

it("updates the rendered window when the viewport grows without scrolling", () => {
  let height = 340;
  let resize = () => {};
  const disconnect = vi.fn();
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(
    () => height,
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe() {}
      disconnect = disconnect;
    },
  );
  function List() {
    const ref = useRef<HTMLDivElement>(null);
    const window = useVirtualCommitWindow(ref, 3000, 34000, 8);
    return (
      <div
        ref={ref}
        data-testid="range"
        data-start={window.start}
        data-end={window.end}
      />
    );
  }
  const view = render(<List />);
  expect(screen.getByTestId("range").dataset.start).toBe("992");
  expect(screen.getByTestId("range").dataset.end).toBe("1018");
  act(() => {
    height = 2040;
    resize();
  });
  expect(screen.getByTestId("range").dataset.end).toBe("1068");
  view.unmount();
  expect(disconnect).toHaveBeenCalledOnce();
});
