import { afterEach, expect, it } from "vitest";
import { mount } from "../../ui/bindings";
import { GraphCell } from "./GraphCell";
import type { GraphRow } from "./graph";
import { commitRowHeight } from "../../theme/metrics";
import { graphInset, graphLaneWidth, graphWidth, graphX } from "./graphMetrics";

const boxes: HTMLElement[] = [];
afterEach(() => boxes.splice(0).forEach((box) => box.remove()));
function host() {
  const box = document.createElement("section");
  boxes.push(box);
  document.body.append(box);
  return box;
}
const sparse = new Array<string>(3);
sparse[0] = "tip";
sparse[2] = "parallel";
const row: GraphRow = {
  lane: 0,
  introduced: false,
  before: sparse,
  after: ["base", "parallel"],
  edges: [
    { from: 0, to: 1 },
    { from: 2, to: 2, boundary: true },
  ],
};

it("renders native SVG geometry with the existing spacing, curves and sparse lanes", () => {
  const box = host();
  const page = mount(box, <GraphCell row={row} lanes={3} />);
  const svg = box.querySelector("svg")!;
  const middle = commitRowHeight / 2;
  const control = middle * 1.5;
  expect(svg.namespaceURI).toBe("http://www.w3.org/2000/svg");
  expect(svg.getAttribute("viewBox")).toBe(
    `0 0 ${graphWidth(3)} ${commitRowHeight}`,
  );
  expect(svg.getAttribute("width")).toBe(String(graphWidth(3)));
  expect(
    [...svg.querySelectorAll("path")].map((path) => path.getAttribute("d")),
  ).toEqual([
    `M ${graphX(0)} ${middle} C ${graphX(0)} ${control} ${graphX(1)} ${control} ${graphX(1)} ${commitRowHeight}`,
    `M ${graphX(2)} ${middle} V ${commitRowHeight}`,
    `M ${graphX(0)} 0 L ${graphX(0)} ${middle}`,
    `M ${graphX(2)} 0 L ${graphX(2)} ${middle}`,
  ]);
  expect(svg.querySelector('path[stroke-dasharray="2 3"]')).toBeTruthy();
  expect(svg.querySelectorAll("g,div")).toHaveLength(0);
  expect(svg.querySelector("circle")?.getAttribute("cx")).toBe(
    String(graphInset),
  );
  page.update(<GraphCell row={row} lanes={100} />);
  expect(svg.getAttribute("width")).toBe("420");
  page.update(<GraphCell row={row} lanes={100} fixedSpacing />);
  expect(svg.getAttribute("width")).toBe(
    String(2 * graphInset + 99 * graphLaneWidth),
  );
  page.unmount();
});

it("keeps the interactive repository dot while native lane geometry changes", () => {
  const box = host();
  const color = (lane: number) => `var(--lane-${lane})`;
  const page = mount(
    box,
    <GraphCell row={row} lanes={3} repository="repo" color={color} />,
  );
  const dot = box.querySelector("circle.graph-commit-dot")!;
  expect(dot).toBeTruthy();
  const next = {
    ...row,
    lane: 1,
    introduced: true,
    edges: [{ from: 1, to: 0 }],
  };
  page.update(
    <GraphCell row={next} lanes={3} repository="repo" color={color} />,
  );
  expect(box.querySelector("circle.graph-commit-dot")).toBe(dot);
  expect(box.querySelectorAll("circle")).toHaveLength(1);
  expect(dot.getAttribute("cx")).toBe(String(graphX(1)));
  expect(dot.getAttribute("fill")).toBe("var(--lane-1)");
  expect(box.querySelector('path[stroke="var(--lane-1)"]')).toBeTruthy();
  page.unmount();
});
