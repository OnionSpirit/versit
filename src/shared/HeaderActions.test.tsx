import { afterEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { HeaderActionLayout } from "./HeaderActionLayout";
import { HeaderActions } from "./HeaderActions";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("keeps labels visible when they fit and preserves focus and actions when compacting", () => {
  vi.useFakeTimers();
  let width = 1040;
  const resize: (() => void)[] = [];
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resize.push(callback);
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("requestAnimationFrame", (callback: () => void) =>
    setTimeout(callback, 0),
  );
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(
    function (this: HTMLElement) {
      return this.tagName === "HEADER" ? width : 0;
    },
  );
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      return {
        width: this.classList.contains("header-actions-measure") ? 127.5 : 80,
      } as DOMRect;
    },
  );
  const onSelect = vi.fn();
  render(
    <header>
      <span>Project</span>
      <HeaderActionLayout>
        <HeaderActions selected="log" onSelect={onSelect} />
      </HeaderActionLayout>
      <span>Controls</span>
    </header>,
  );
  act(() => vi.runOnlyPendingTimers());
  const log = screen.getByRole("button", { name: "Git Log" });
  expect(log.getAttribute("data-header-labels")).toBe("visible");
  expect(
    document.querySelector(".common-action .lucide-chevron-down"),
  ).toBeNull();
  expect(log.hasAttribute("data-hint")).toBe(false);
  expect(log.getAttribute("aria-pressed")).toBe("true");
  expect(
    document.querySelectorAll(".common-action > .attached-join"),
  ).toHaveLength(1);
  expect(log.querySelector(".attached-join")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Patch" }));
  expect(onSelect).toHaveBeenCalledWith("patch");
  onSelect.mockClear();
  log.focus();
  width = 600;
  act(() => {
    resize.forEach((callback) => callback());
    vi.runOnlyPendingTimers();
  });
  expect(log.getAttribute("data-header-labels")).toBe("compact");
  expect(log.querySelector(":scope > .lucide-chevron-down")).toBeNull();
  expect(log.getAttribute("data-hint")).toBe("Git Log");
  expect(document.activeElement).toBe(log);
  fireEvent.click(log);
  expect(onSelect).toHaveBeenCalledExactlyOnceWith("log");
  width = 1040;
  act(() => {
    resize.forEach((callback) => callback());
    vi.runOnlyPendingTimers();
  });
  expect(log.getAttribute("data-header-labels")).toBe("visible");
  expect(
    document.querySelector(".common-action .lucide-chevron-down"),
  ).toBeNull();
  expect(
    screen.getAllByRole("button").map((b) => b.getAttribute("aria-label")),
  ).toEqual(["Changes", "Git Log", "Sync", "Stash", "Patch"]);
});
