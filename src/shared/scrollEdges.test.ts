import { afterEach, expect, it, vi } from "vitest";
import { fireEvent } from "@testing-library/react";
import { measureEdges } from "./scrollEdges";

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

function mountList(height: number, rowHeight = 34, count = 10) {
  const list = document.createElement("div");
  list.style.fontSize = "14px";
  document.body.append(list);
  Object.defineProperties(list, {
    clientHeight: { configurable: true, value: height },
    scrollHeight: { value: count * rowHeight + 500 },
  });
  for (let i = 0; i < count; i++) {
    const row = document.createElement("button");
    row.className = "log-row";
    row.style.fontSize = "14px";
    row.textContent = "Commit " + i;
    Object.defineProperty(row, "offsetHeight", { value: rowHeight });
    list.append(row);
  }
  return list;
}

it("leaves five complete records clear when both list edges are blurred", () => {
  const list = mountList(264);
  list.scrollTop = 100;
  measureEdges(list);
  expect(list.style.getPropertyValue("--scroll-edge")).toBe("30px");
  expect(list.hasAttribute("data-scroll-above")).toBe(true);
  expect(list.hasAttribute("data-scroll-below")).toBe(true);
  expect(list.hasAttribute("data-scroll-compact")).toBe(false);
  list.scrollTop = 0;
  measureEdges(list);
  expect(list.style.getPropertyValue("--scroll-edge")).toBe("30px");
});

it("accounts for row gaps and list padding before allocating the blur", () => {
  const list = mountList(272, 30);
  list.style.cssText =
    "display:flex;flex-direction:column;row-gap:8px;padding:6px 12px 10px 9px";
  measureEdges(list);
  expect(list.style.getPropertyValue("--scroll-edge")).toBe("26px");
  expect(list.style.getPropertyValue("--scroll-inset-left")).toBe("9px");
  expect(list.style.getPropertyValue("--scroll-inset-right")).toBe("12px");
});

it("keeps compact jump controls operable without selecting records", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  const list = mountList(170);
  const select = vi.fn();
  list.querySelector("button")!.addEventListener("click", select);
  measureEdges(list);
  expect(list.style.getPropertyValue("--scroll-edge")).toBe("0px");
  expect(list.hasAttribute("data-scroll-compact")).toBe(true);
  const down = list.querySelector<HTMLButtonElement>(
    '[data-scroll-jump="bottom"]',
  )!;
  down.focus();
  fireEvent.click(down);
  expect(list.scrollTop).toBe(list.scrollHeight - list.clientHeight);
  const up = list.querySelector<HTMLButtonElement>('[data-scroll-jump="top"]')!;
  expect(document.activeElement).toBe(up);
  fireEvent.click(up);
  expect(list.scrollTop).toBe(0);
  expect(document.activeElement).toBe(down);
  expect(select).not.toHaveBeenCalled();
});

it.each(["stash-entry", "branch-filter"])(
  "uses actual %s heights and ignores hidden records and jump controls",
  (className) => {
    const list = mountList(420, 28, 0);
    const hidden = document.createElement("div");
    hidden.hidden = true;
    hidden.innerHTML = '<button class="menu-row">Hidden</button>';
    Object.defineProperty(hidden.firstElementChild, "offsetHeight", {
      value: 900,
    });
    list.append(hidden);
    const row = document.createElement("button");
    row.className = className;
    row.style.fontSize = "14px";
    Object.defineProperty(row, "offsetHeight", { value: 60 });
    list.append(row);
    measureEdges(list);
    expect(list.style.getPropertyValue("--scroll-edge")).toBe("30px");
    const jump = list.querySelector('[data-scroll-jump="bottom"]')!;
    Object.defineProperty(jump, "offsetHeight", { value: 500 });
    measureEdges(list);
    expect(list.style.getPropertyValue("--scroll-edge")).toBe("30px");
  },
);

it("restores full edge depth after expanding the list", () => {
  const list = mountList(170);
  measureEdges(list);
  expect(list.hasAttribute("data-scroll-compact")).toBe(true);
  Object.defineProperty(list, "clientHeight", { value: 500 });
  measureEdges(list);
  expect(list.style.getPropertyValue("--scroll-edge")).toBe("102px");
  expect(list.hasAttribute("data-scroll-compact")).toBe(false);
});
