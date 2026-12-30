import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { GraphCell } from "./GraphCell";
import type { GraphRow } from "./graph";

const row: GraphRow = {
  lane: 1,
  introduced: false,
  before: ["a", "b"],
  after: ["c"],
  edges: [{ from: 1, to: 0 }],
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  Reflect.deleteProperty(HTMLElement.prototype, "showPopover");
  Reflect.deleteProperty(HTMLElement.prototype, "hidePopover");
});

function dot() {
  return document.querySelector<SVGCircleElement>(".graph-commit-dot")!;
}
function reveal() {
  fireEvent.pointerEnter(dot());
  act(() => vi.advanceTimersByTime(700));
  return screen.getByRole("tooltip");
}

it("keeps local graph cells passive and opens a repository only from its commit dot", () => {
  const view = render(<GraphCell row={row} lanes={2} />);
  expect(document.querySelector(".graph-commit-dot")).toBeNull();
  expect(document.querySelector("svg")!.getAttribute("width")).toBe("37");
  view.rerender(<GraphCell row={row} lanes={2} repository="onion" />);
  fireEvent.pointerEnter(document.querySelector("path")!);
  act(() => vi.advanceTimersByTime(1000));
  expect(screen.queryByRole("tooltip")).toBeNull();
  fireEvent.pointerEnter(dot());
  act(() => vi.advanceTimersByTime(699));
  expect(screen.queryByRole("tooltip")).toBeNull();
  act(() => vi.advanceTimersByTime(1));
  expect(screen.getByRole("tooltip").textContent).toBe("onion");
  expect(dot().getAttribute("tabindex")).toBeNull();
});

it.each([1, 2, 4, 32, 80])(
  "keeps exactly half-row lane spacing for %i lanes in Git Log",
  (lanes) => {
    const graphRow = {
      ...row,
      lane: lanes - 1,
      before: Array<string>(lanes).fill("a"),
      edges: [{ from: lanes - 1, to: 0 }],
    };
    render(<GraphCell row={graphRow} lanes={lanes} fixedSpacing />);
    const svg = document.querySelector("svg")!;
    const width = 20 + (lanes - 1) * 17;
    expect(svg.getAttribute("width")).toBe(String(width));
    expect(svg.getAttribute("height")).toBe("34");
    expect(svg.getAttribute("viewBox")).toBe(`0 0 ${width} 34`);
    const x = 10 + (lanes - 1) * 17;
    expect(svg.querySelector("circle")!.getAttribute("cx")).toBe(String(x));
    expect(svg.querySelector("path")!.getAttribute("d")).toBe(
      `M ${x} 17 ${x === 10 ? "V 34" : `C ${x} 25.5 10 25.5 10 34`}`,
    );
    const ascending = [...svg.querySelectorAll("path")]
      .slice(1)
      .map((path) => Number(path.getAttribute("d")!.split(" ")[1]));
    expect(ascending).toEqual(
      Array.from({ length: lanes }, (_, lane) => 10 + lane * 17),
    );
    expect(width - x).toBe(10);
  },
);

it("curves both forks and joins with vertical tangents at each end", () => {
  render(
    <GraphCell
      row={{
        ...row,
        edges: [
          { from: 0, to: 1 },
          { from: 1, to: 0 },
        ],
      }}
      lanes={2}
      fixedSpacing
    />,
  );
  expect(
    [...document.querySelectorAll("path")]
      .slice(0, 2)
      .map((p) => p.getAttribute("d")),
  ).toEqual([
    "M 10 17 C 10 25.5 27 25.5 27 34",
    "M 27 17 C 27 25.5 10 25.5 10 34",
  ]);
});

it("keeps the existing graph width cap outside Git Log", () => {
  render(<GraphCell row={row} lanes={80} />);
  const svg = document.querySelector("svg")!;
  expect(svg.getAttribute("width")).toBe("420");
  expect(svg.getAttribute("viewBox")).toBe("0 0 1363 34");
});

it("anchors the full name to the scaled circle and opens to the left near the window edge", () => {
  const show = vi.fn(),
    hide = vi.fn();
  Object.defineProperty(HTMLElement.prototype, "showPopover", {
    configurable: true,
    value: show,
  });
  Object.defineProperty(HTMLElement.prototype, "hidePopover", {
    configurable: true,
    value: hide,
  });
  vi.spyOn(SVGElement.prototype, "getBoundingClientRect").mockReturnValue(
    new DOMRect(innerWidth - 24, 96, 4, 8),
  );
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 160, 32),
  );
  render(
    <GraphCell row={row} lanes={2} repository="the complete repository name" />,
  );
  const panel = reveal();
  expect(panel.textContent).toBe("the complete repository name");
  expect(panel.parentElement).toBe(document.body);
  expect(panel.dataset.side).toBe("left");
  expect(Number.parseFloat(panel.style.left)).toBe(innerWidth - 168);
  expect(Number.parseFloat(panel.style.top)).toBe(84);
  expect(show).toHaveBeenCalledOnce();
  fireEvent.keyDown(window, { key: "Escape" });
  expect(screen.queryByRole("tooltip")).toBeNull();
  expect(hide).toHaveBeenCalledOnce();
});

it("allows entering the reveal and clicking it to select the same commit", () => {
  const choose = vi.fn();
  render(
    <button onClick={choose}>
      <GraphCell row={row} lanes={2} repository="onion" />
    </button>,
  );
  const panel = reveal();
  fireEvent.pointerLeave(dot(), { relatedTarget: panel });
  expect(screen.getByRole("tooltip")).toBe(panel);
  fireEvent.click(panel);
  expect(choose).toHaveBeenCalledOnce();
  expect(screen.queryByRole("tooltip")).toBeNull();
});

it("cancels a departed hover and dismisses on scrolling, hiding or changing the virtual row", async () => {
  const view = render(
    <div data-testid="list">
      <GraphCell row={row} lanes={2} repository="onion" />
    </div>,
  );
  fireEvent.pointerEnter(dot());
  fireEvent.pointerLeave(dot());
  act(() => vi.advanceTimersByTime(1000));
  expect(screen.queryByRole("tooltip")).toBeNull();
  fireEvent.pointerEnter(dot());
  fireEvent.scroll(screen.getByTestId("list"));
  act(() => vi.advanceTimersByTime(1000));
  expect(screen.queryByRole("tooltip")).toBeNull();
  reveal();
  fireEvent.scroll(screen.getByTestId("list"));
  expect(screen.queryByRole("tooltip")).toBeNull();
  reveal();
  await act(async () => {
    screen.getByTestId("list").hidden = true;
  });
  expect(screen.queryByRole("tooltip")).toBeNull();
  screen.getByTestId("list").hidden = false;
  reveal();
  view.rerender(
    <GraphCell row={{ ...row }} lanes={2} repository="another repository" />,
  );
  expect(screen.queryByRole("tooltip")).toBeNull();
  reveal();
  view.unmount();
  expect(screen.queryByRole("tooltip")).toBeNull();
});
