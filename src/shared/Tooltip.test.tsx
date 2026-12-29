import { beforeEach, afterEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { Tooltip, HintLayer } from "./Tooltip";
beforeEach(() => {
  render(<HintLayer />);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  Reflect.deleteProperty(HTMLElement.prototype, "showPopover");
  Reflect.deleteProperty(HTMLElement.prototype, "hidePopover");
});
it("describes a focused icon button and dismisses on Escape without stealing focus", () => {
  render(
    <Tooltip label="Refresh repository">
      <button aria-label="Refresh" />
    </Tooltip>,
  );
  const button = screen.getByRole("button");
  button.focus();
  fireEvent.focus(button);
  expect(screen.getByRole("tooltip").textContent).toBe("Refresh repository");
  expect(button.getAttribute("aria-describedby")).toBe(
    screen.getByRole("tooltip").id,
  );
  fireEvent.keyDown(window, { key: "Escape" });
  expect(screen.queryByRole("tooltip")).toBeNull();
  expect(document.activeElement).toBe(button);
});
it("uses the top layer and clamps placement for pointer-triggered tooltips", () => {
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
  render(
    <Tooltip label="Close">
      <button aria-label="Close" />
    </Tooltip>,
  );
  vi.useFakeTimers();
  const source = screen.getByRole("button").parentElement!;
  fireEvent.pointerOver(source);
  expect(screen.queryByRole("tooltip")).toBeNull();
  act(() => vi.advanceTimersByTime(700));
  const panel = screen.getByRole("tooltip");
  expect(show).toHaveBeenCalledOnce();
  expect(parseFloat(panel.style.left)).toBeGreaterThanOrEqual(0);
  expect(parseFloat(panel.style.top)).toBeGreaterThanOrEqual(0);
  fireEvent.pointerOut(source);
  expect(screen.queryByRole("tooltip")).toBeNull();
  expect(hide).toHaveBeenCalledOnce();
});
it("keeps a single hint, preserves descriptions and dismisses on activation", () => {
  const focus = vi.fn(),
    click = vi.fn();
  render(
    <>
      <Tooltip label="First">
        <button>One</button>
      </Tooltip>
      <Tooltip inline label="Second">
        <button onFocus={focus} onClick={click} aria-describedby="help">
          Two
        </button>
      </Tooltip>
    </>,
  );
  const [one, two] = screen.getAllByRole("button");
  fireEvent.focus(one);
  vi.useFakeTimers();
  fireEvent.pointerOver(two);
  act(() => vi.advanceTimersByTime(700));
  const tip = screen.getByRole("tooltip");
  expect(tip.textContent).toBe("Second");
  expect(two.getAttribute("aria-describedby")).toBe("help " + tip.id);
  fireEvent.focus(two);
  expect(focus).toHaveBeenCalledOnce();
  fireEvent.click(two);
  expect(click).toHaveBeenCalledOnce();
  expect(screen.queryByRole("tooltip")).toBeNull();
  expect(two.getAttribute("aria-describedby")).toBe("help");
});
it("opens sideways over adjacent actions", () => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      if (this.classList.contains("primary"))
        return new DOMRect(200, 100, 100, 40);
      if (this.getAttribute("role") === "tooltip")
        return new DOMRect(0, 0, 100, 40);
      return new DOMRect(100, 100, 100, 40);
    },
  );
  render(
    <nav data-hint-bar="rail">
      <Tooltip label="Options">
        <button>Menu</button>
      </Tooltip>
      <button className="primary">Commit</button>
    </nav>,
  );
  fireEvent.focus(screen.getByText("Menu"));
  expect(parseFloat(screen.getByRole("tooltip").style.top)).toBe(100);
  expect(screen.getByText("Menu").dataset.extension).toBe("right");
  fireEvent.keyDown(window, { key: "Escape" });
  expect(screen.getByText("Menu").dataset.extension).toBeUndefined();
});
it("dismisses on keyboard departure even if the pointer has not moved", () => {
  render(
    <Tooltip inline label="Options">
      <button>Menu</button>
    </Tooltip>,
  );
  const button = screen.getByRole("button");
  fireEvent.pointerOver(button);
  fireEvent.focus(button);
  expect(screen.getByRole("tooltip")).toBeTruthy();
  fireEvent.blur(button);
  expect(screen.queryByRole("tooltip")).toBeNull();
});

it("requires continuous hover and dismisses immediately even with focus", () => {
  vi.useFakeTimers();
  render(
    <Tooltip inline label="Options">
      <button>Menu</button>
    </Tooltip>,
  );
  const button = screen.getByRole("button");
  fireEvent.pointerOver(button);
  act(() => vi.advanceTimersByTime(699));
  expect(screen.queryByRole("tooltip")).toBeNull();
  fireEvent.pointerOut(button);
  act(() => vi.advanceTimersByTime(1000));
  expect(screen.queryByRole("tooltip")).toBeNull();
  fireEvent.pointerOver(button);
  act(() => vi.advanceTimersByTime(700));
  expect(screen.getByRole("tooltip")).toBeTruthy();
  fireEvent.focus(button);
  fireEvent.pointerOut(button);
  expect(screen.queryByRole("tooltip")).toBeNull();
});
it("cancels a pending tooltip on Escape, activation and unmount", () => {
  vi.useFakeTimers();
  const view = render(
    <Tooltip inline label="Options">
      <button>Menu</button>
    </Tooltip>,
  );
  const button = screen.getByRole("button");
  fireEvent.pointerOver(button);
  fireEvent.keyDown(window, { key: "Escape" });
  act(() => vi.advanceTimersByTime(700));
  expect(screen.queryByRole("tooltip")).toBeNull();
  fireEvent.pointerOver(button);
  fireEvent.click(button);
  act(() => vi.advanceTimersByTime(700));
  expect(screen.queryByRole("tooltip")).toBeNull();
  fireEvent.pointerOver(button);
  view.unmount();
  act(() => vi.advanceTimersByTime(700));
  expect(screen.queryByRole("tooltip")).toBeNull();
});
it.each(["rail"])("overlays %s without changing its layout", (name) => {
  render(
    <header data-hint-bar={name}>
      <Tooltip inline label="Action">
        <button>Icon</button>
      </Tooltip>
      <button>Next</button>
    </header>,
  );
  const button = screen.getByText("Icon");
  fireEvent.focus(button);
  expect(screen.getByRole("tooltip").parentElement).toBe(button);
  expect(button.firstChild?.textContent).toBe("Icon");
  expect(button.dataset.extension).toBe("right");
});
it("describes the nearest text in a row and drops stale virtualized content", async () => {
  vi.useFakeTimers();
  const view = render(
    <div data-hint="Row">
      <span data-hint="Branch">main</span>
    </div>,
  );
  fireEvent.pointerOver(screen.getByText("main"));
  act(() => vi.advanceTimersByTime(700));
  expect(screen.getByRole("tooltip").textContent).toBe("Branch");
  view.unmount();
  await act(async () => {});
  expect(screen.queryByRole("tooltip")).toBeNull();
});
it.each(["overlay-heading", "changes-file", "menu-row", "views"])(
  "uses a passive callout for ordinary %s buttons even inside a header",
  (name) => {
    render(
      <header data-hint-bar="header">
        <div className={name}>
          <Tooltip label="File history">
            <button>History</button>
          </Tooltip>
        </div>
      </header>,
    );
    const button = screen.getByRole("button");
    fireEvent.focus(button);
    const popup = screen.getByRole("tooltip");
    expect(popup.classList.contains("is-callout")).toBe(true);
    expect(button.contains(popup)).toBe(false);
    expect(button.hasAttribute("data-extension")).toBe(false);
  },
);
it("expands a rail action left at the viewport edge", () => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      return this.getAttribute("role") === "tooltip"
        ? new DOMRect(0, 0, 140, 36)
        : new DOMRect(innerWidth - 30, 150, 24, 24);
    },
  );
  render(
    <header data-hint-bar="rail">
      <Tooltip inline label="Edit working file">
        <button>Edit</button>
      </Tooltip>
    </header>,
  );
  fireEvent.focus(screen.getByRole("button"));
  const hint = screen.getByRole("tooltip");
  expect(hint.dataset.side).toBe("left");
  expect(hint.style.top).toBe("144px");
});
it("dismisses a live extension if its action becomes disabled", async () => {
  const action = (disabled: boolean) => (
    <nav data-hint-bar="rail">
      <Tooltip label="Push">
        <button disabled={disabled}>Push</button>
      </Tooltip>
    </nav>
  );
  const view = render(action(false));
  const button = screen.getByRole("button");
  fireEvent.focus(button);
  expect(button.dataset.extension).toBe("right");
  view.rerender(action(true));
  await act(async () => {});
  expect(screen.queryByRole("tooltip")).toBeNull();
  expect(button.dataset.extension).toBeUndefined();
});
it("does not revive a menu hint on focus restoration as the menu closes", () => {
  vi.useFakeTimers();
  const picker = (open: boolean) => (
    <Tooltip inline label="Actions">
      <button
        className="actions-menu"
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        Branch
      </button>
    </Tooltip>
  );
  const view = render(picker(true));
  const button = screen.getByRole("button");
  fireEvent.pointerOver(button);
  fireEvent.focus(button);
  view.rerender(picker(false));
  act(() => vi.advanceTimersByTime(800));
  expect(screen.queryByRole("tooltip")).toBeNull();
  fireEvent.blur(button);
  fireEvent.focus(button);
  expect(screen.getByRole("tooltip").textContent).toBe("Actions");
});
it("suppresses nested text hints while their menu is open", async () => {
  vi.useFakeTimers();
  render(
    <button aria-haspopup="menu" aria-expanded="false">
      <span data-hint="Project path">project</span>
    </button>,
  );
  fireEvent.pointerOver(screen.getByText("project"));
  act(() => vi.advanceTimersByTime(700));
  expect(screen.getByRole("tooltip").textContent).toBe("Project path");
  await act(async () =>
    screen.getByRole("button").setAttribute("aria-expanded", "true"),
  );
  expect(screen.queryByRole("tooltip")).toBeNull();
});
it("keeps the expanded button live across the seam and activates the original action once", () => {
  const action = vi.fn();
  render(
    <nav data-hint-bar="rail">
      <Tooltip label="Git Log">
        <button onClick={action}>History</button>
      </Tooltip>
    </nav>,
  );
  const button = screen.getByRole("button");
  vi.useFakeTimers();
  fireEvent.pointerOver(button);
  act(() => vi.advanceTimersByTime(700));
  const label = screen.getByRole("tooltip");
  expect(button.contains(label)).toBe(true);
  fireEvent.pointerOut(button, { relatedTarget: label });
  fireEvent.pointerOver(label, { relatedTarget: button });
  expect(label.isConnected).toBe(true);
  fireEvent.pointerOut(label, { relatedTarget: button });
  fireEvent.pointerOver(button, { relatedTarget: label });
  expect(label.isConnected).toBe(true);
  fireEvent.pointerDown(label);
  fireEvent.focus(button);
  fireEvent.pointerUp(label);
  expect(label.isConnected).toBe(true);
  fireEvent.click(label);
  expect(action).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("tooltip")).toBeNull();
});
it("uses a passive callout for text and disabled actions", () => {
  render(
    <>
      <span data-hint="Project path">project</span>
      <button disabled data-hint="Unavailable">
        Disabled
      </button>
    </>,
  );
  vi.useFakeTimers();
  for (const name of ["project", "Disabled"]) {
    const target = screen.getByText(name);
    fireEvent.pointerOver(target);
    act(() => vi.advanceTimersByTime(700));
    expect(screen.getByRole("tooltip").classList.contains("is-callout")).toBe(
      true,
    );
    expect(target.dataset.extension).toBeUndefined();
    fireEvent.pointerOut(target);
    expect(screen.queryByRole("tooltip")).toBeNull();
  }
});
it("shows a passive callout under compact header actions without covering adjacent tabs", () => {
  render(
    <header className="live-header" data-hint-bar="header">
      <button
        className="common-action"
        aria-pressed="true"
        data-hint="Common Changes"
      >
        Changes
      </button>
    </header>,
  );
  const button = screen.getByRole("button");
  fireEvent.focus(button);
  const label = screen.getByRole("tooltip");
  expect(label.classList.contains("is-callout")).toBe(true);
  expect(button.dataset.extension).toBeUndefined();
  expect(button.getAttribute("aria-pressed")).toBe("true");
});

it("keeps the accessible name and ignores unrelated list updates during expansion", async () => {
  const view = render(
    <>
      <nav data-hint-bar="rail">
        <Tooltip label="Fetch from remote">
          <button aria-label="Fetch" />
        </Tooltip>
      </nav>
      <section />
    </>,
  );
  const button = screen.getByRole("button", { name: "Fetch" });
  fireEvent.focus(button);
  const popup = screen.getByRole("tooltip");
  const read = vi.spyOn(button, "getBoundingClientRect");
  await act(async () => {
    view.container
      .querySelector("section")!
      .append(document.createElement("div"));
  });
  expect(screen.getByRole("button", { name: "Fetch" })).toBe(button);
  expect(screen.getByRole("tooltip")).toBe(popup);
  expect(read).not.toHaveBeenCalled();
  await act(async () => {
    button.closest("nav")!.hidden = true;
  });
  expect(screen.queryByRole("tooltip")).toBeNull();
  expect(button.hasAttribute("aria-describedby")).toBe(false);
});

it("does not place the same action twice on the initial ResizeObserver delivery", () => {
  let deliver = () => {};
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        deliver = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  try {
    render(
      <nav data-hint-bar="rail">
        <button data-hint="Pull">Pull</button>
      </nav>,
    );
    const button = screen.getByRole("button");
    const measure = vi.spyOn(button, "getBoundingClientRect");
    fireEvent.focus(button);
    deliver();
    expect(measure).toHaveBeenCalledTimes(1);
    deliver();
    expect(measure).toHaveBeenCalledTimes(2);
  } finally {
    vi.unstubAllGlobals();
  }
});
