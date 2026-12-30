import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { measureEdges, observeScrollEdges } from "../../shared/scrollEdges";
import { ChangesTree } from "./ChangesTree";
import type { ChangeGroup } from "./model";
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const groups: ChangeGroup[] = [
  {
    key: "commit",
    label: "Commit",
    files: [
      {
        key: "file",
        id: "file",
        path: "src/test.ts",
        status: "M",
        oldPath: null,
        repoId: "repo",
        repository: "/tmp/repo",
        oid: "abc",
        parent: null,
      },
    ],
  },
];
it("keeps View diff outside the scrollable files and removes the fade at the bottom", () => {
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(100);
  const show = vi.fn();
  render(<ChangesTree groups={groups} onSelect={vi.fn()} showDiff={show} />);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const stop = observeScrollEdges();
  const scroll = screen.getByLabelText("Changed files");
  const action = screen.getByRole("button", { name: "View diff" });
  expect(scroll.contains(action)).toBe(false);
  expect(scroll.hasAttribute("data-scroll-below")).toBe(true);
  scroll.scrollTop = 300;
  fireEvent.scroll(scroll);
  expect(scroll.hasAttribute("data-scroll-below")).toBe(false);
  expect(scroll.hasAttribute("data-scroll-above")).toBe(true);
  stop();
  fireEvent.click(action);
  expect(show).toHaveBeenCalledWith(groups[0].files);
});
it("selects on one click, opens once on a double click or Enter", () => {
  const select = vi.fn(),
    open = vi.fn();
  render(<ChangesTree groups={groups} onSelect={select} onOpen={open} />);
  const button = document.querySelector<HTMLElement>(
    `[data-hint=${JSON.stringify("src/test.ts")}]`,
  )!;
  fireEvent.click(button);
  expect(select).toHaveBeenCalledWith(groups[0].files[0]);
  expect(open).not.toHaveBeenCalled();
  fireEvent.doubleClick(button);
  expect(open).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(button, { key: "Enter" });
  expect(open).toHaveBeenCalledTimes(2);
});

it.each([
  [12, 90],
  [14, 90],
  [16, 60],
])("uses the edge depth for %ipx rows", (fontSize, depth) => {
  render(<ChangesTree groups={groups} />);
  const list = screen.getByLabelText("Changed files");
  const row = list.querySelector<HTMLElement>(".changes-file")!;
  row.style.fontSize = fontSize + "px";
  Object.defineProperty(row, "offsetHeight", { value: 30 });
  Object.defineProperty(list, "clientHeight", { value: 400 });
  let height = 600;
  Object.defineProperty(list, "scrollHeight", { get: () => height });
  measureEdges(list);
  expect(list.style.getPropertyValue("--scroll-edge")).toBe(depth + "px");
  expect(list.hasAttribute("data-scroll-below")).toBe(true);
  height = 100;
  measureEdges(list);
  expect(list.hasAttribute("data-scroll-below")).toBe(false);
});

it("skips list measurements for top-layer hints but measures inserted rows", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const { container } = render(
    <div data-scroll-list="">
      <button>Action</button>
    </div>,
  );
  const list = container.firstElementChild as HTMLElement;
  const button = list.querySelector("button")!;
  const stop = observeScrollEdges();
  const reads = vi.spyOn(list, "scrollHeight", "get");
  try {
    const hint = document.createElement("span");
    hint.className = "versit-tooltip";
    button.append(hint);
    await Promise.resolve();
    hint.remove();
    await Promise.resolve();
    expect(reads).not.toHaveBeenCalled();
    list.append(document.createElement("div"));
    await Promise.resolve();
    expect(reads).toHaveBeenCalledOnce();
  } finally {
    stop();
  }
});

it("covers list padding and compensates flex gaps at both scroll edges", () => {
  const { container } = render(
    <div
      data-scroll-list=""
      style={{
        display: "flex",
        flexDirection: "column",
        rowGap: "8px",
        padding: "6px 12px 10px 9px",
      }}
    >
      <button>Row</button>
    </div>,
  );
  const list = container.firstElementChild as HTMLElement;
  Object.defineProperty(list, "clientHeight", { value: 100 });
  Object.defineProperty(list, "scrollHeight", { value: 400 });
  list.scrollTop = 100;
  measureEdges(list);
  expect(list.style.getPropertyValue("--scroll-inset-top")).toBe("6px");
  expect(list.style.getPropertyValue("--scroll-inset-bottom")).toBe("10px");
  expect(list.style.getPropertyValue("--scroll-inset-left")).toBe("9px");
  expect(list.style.getPropertyValue("--scroll-inset-right")).toBe("12px");
  expect(list.style.getPropertyValue("--scroll-edge-gap")).toBe("8px");
  expect(list.hasAttribute("data-scroll-above")).toBe(true);
  expect(list.hasAttribute("data-scroll-below")).toBe(true);
  list.style.display = "block";
  measureEdges(list);
  expect(list.style.getPropertyValue("--scroll-edge-gap")).toBe("0px");
});

it("jumps to the ends of the owning list without selecting a file or submitting", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  const select = vi.fn(),
    submit = vi.fn();
  render(
    <form onSubmit={submit}>
      <ChangesTree groups={groups} onSelect={select} />
    </form>,
  );
  const list = screen.getByLabelText("Changed files");
  Object.defineProperties(list, {
    scrollHeight: { value: 470 },
    clientHeight: { value: 100 },
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const stop = observeScrollEdges();
  try {
    expect(screen.queryByRole("button", { name: "Scroll to top" })).toBeNull();
    const down = screen.getByRole("button", { name: "Scroll to bottom" });
    down.focus();
    fireEvent.click(down);
    expect(list.scrollTop).toBe(370);
    fireEvent.scroll(list);
    expect(
      screen.queryByRole("button", { name: "Scroll to bottom" }),
    ).toBeNull();
    const up = screen.getByRole("button", { name: "Scroll to top" });
    expect(document.activeElement).toBe(up);
    fireEvent.click(up);
    expect(document.activeElement).toBe(down);
    expect(list.scrollTop).toBe(0);
    expect(select).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  } finally {
    stop();
  }
  expect(list.querySelector(".scroll-jumps")).toBeNull();
});

function animationList(height: number) {
  let now = 0;
  const frames = new Map<number, FrameRequestCallback>();
  let sequence = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.set(++sequence, callback);
    return sequence;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  const list = document.createElement("div");
  document.body.append(list);
  Object.defineProperties(list, {
    scrollHeight: { value: height },
    clientHeight: { value: 100 },
  });
  measureEdges(list);
  return {
    list,
    down: list.querySelector<HTMLButtonElement>('[data-scroll-jump="bottom"]')!,
    tick(value: number) {
      now = value;
      const pending = [...frames.values()];
      frames.clear();
      pending.forEach((callback) => callback(now));
    },
    pending: () => frames.size,
    cleanup() {
      list.remove();
    },
  };
}
it.each([470, 100000])(
  "animates %i pixels in the same 260ms and restores focus at the destination",
  (height) => {
    const state = animationList(height);
    try {
      state.down.focus();
      fireEvent.click(state.down);
      expect(state.list.scrollTop).toBe(0);
      state.tick(130);
      expect(state.list.scrollTop).toBeGreaterThan(0);
      expect(state.list.scrollTop).toBeLessThan(height - 100);
      expect(document.activeElement).toBe(state.down);
      state.tick(260);
      expect(state.list.scrollTop).toBe(height - 100);
      expect(document.activeElement).toBe(
        state.list.querySelector('[data-scroll-jump="top"]'),
      );
      expect(state.pending()).toBe(0);
    } finally {
      state.cleanup();
    }
  },
);
it("cancels animation for manual scrolling and replaces it on a second click", () => {
  const state = animationList(1000);
  try {
    fireEvent.click(state.down);
    state.tick(100);
    const interrupted = state.list.scrollTop;
    fireEvent.wheel(state.list);
    state.tick(260);
    expect(state.list.scrollTop).toBe(interrupted);
    fireEvent.click(state.down);
    state.tick(300);
    fireEvent.click(state.list.querySelector('[data-scroll-jump="top"]')!);
    state.tick(560);
    expect(state.list.scrollTop).toBe(0);
    expect(state.pending()).toBe(0);
    fireEvent.click(state.down);
    state.cleanup();
    state.tick(820);
    expect(state.pending()).toBe(0);
  } finally {
    state.cleanup();
  }
});
