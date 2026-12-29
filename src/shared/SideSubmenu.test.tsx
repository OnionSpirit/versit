import { afterEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { SideSubmenu, SideSubmenuGroup } from "./SideSubmenu";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it("gives real sibling rows priority over the logical hit area", () => {
  vi.stubGlobal("PointerEvent", MouseEvent);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      if (this.className === "side-submenu")
        return { left: 206, right: 506, top: 100, bottom: 330 } as DOMRect;
      return {
        left: 100,
        right: 200,
        top: this.textContent?.includes("B") ? 140 : 100,
        bottom: this.textContent?.includes("B") ? 170 : 130,
      } as DOMRect;
    },
  );
  render(
    <SideSubmenuGroup>
      <SideSubmenu label="A">
        <button>Action A</button>
      </SideSubmenu>
      <SideSubmenu label="B">
        <button>Action B</button>
      </SideSubmenu>
    </SideSubmenuGroup>,
  );
  const a = screen.getByRole("button", { name: "A" });
  const b = screen.getByRole("button", { name: "B" });
  fireEvent.pointerEnter(a, { clientX: 150, clientY: 115 });
  fireEvent.pointerEnter(b, { clientX: 180, clientY: 150 });
  fireEvent.pointerMove(b, { clientX: 105, clientY: 165 });
  expect(screen.queryByRole("region", { name: "A" })).toBeNull();
  expect(screen.getByRole("region", { name: "B" })).toBeTruthy();
  fireEvent.click(a);
  expect(screen.getByRole("region", { name: "A" })).toBeTruthy();
  expect(screen.queryByRole("region", { name: "B" })).toBeNull();
  fireEvent.pointerEnter(a, { clientX: 150, clientY: 115 });
  fireEvent.pointerOut(a, { relatedTarget: null });
  expect(screen.queryByRole("region", { name: "A" })).toBeNull();
});

it("closes keyboard-opened menus from the source with Escape", () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  render(
    <SideSubmenu label="Repository" summary="main">
      <button>Action</button>
    </SideSubmenu>,
  );
  const source = screen.getByRole("button", { name: "Repository" });
  fireEvent.click(source);
  expect(source.getAttribute("aria-controls")).toBe(
    screen.getByRole("region").id,
  );
  fireEvent.keyDown(source, { key: "Escape" });
  expect(screen.queryByRole("region")).toBeNull();
  expect(source.getAttribute("aria-expanded")).toBe("false");
});
it("keeps keyboard navigation in a nested menu until the child closes", () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  render(
    <SideSubmenu label="Parent">
      <SideSubmenu label="Child">
        <button>Action</button>
      </SideSubmenu>
    </SideSubmenu>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Parent" }));
  fireEvent.click(screen.getByRole("button", { name: "Child" }));
  const action = screen.getByRole("button", { name: "Action" });
  action.focus();
  fireEvent.keyDown(action, { key: "Escape" });
  expect(screen.queryByRole("region", { name: "Child" })).toBeNull();
  expect(screen.getByRole("region", { name: "Parent" })).toBeTruthy();
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "Child" }),
  );
  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole("region")).toBeNull();
});

it("closes when keyboard focus leaves its trigger", () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  render(
    <>
      <SideSubmenu label="Repository">
        <button>Action</button>
      </SideSubmenu>
      <button>Outside</button>
    </>,
  );
  const source = screen.getByRole("button", { name: "Repository" });
  source.focus();
  fireEvent.click(source);
  act(() => screen.getByRole("button", { name: "Outside" }).focus());
  expect(screen.queryByRole("region")).toBeNull();
});

it("dismisses the deepest hovered menu first without stealing search focus", () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  render(
    <>
      <input aria-label="Search" />
      <SideSubmenu label="Parent">
        <SideSubmenu label="Child">
          <button>Action</button>
        </SideSubmenu>
      </SideSubmenu>
    </>,
  );
  const search = screen.getByRole("textbox");
  search.focus();
  for (const name of ["Parent", "Child"])
    fireEvent.pointerEnter(screen.getByRole("button", { name }));
  expect(screen.getAllByRole("region")).toHaveLength(2);
  fireEvent.keyDown(search, { key: "Escape" });
  expect(screen.queryByRole("region", { name: "Child" })).toBeNull();
  expect(screen.getByRole("region", { name: "Parent" })).toBeTruthy();
  fireEvent.keyDown(search, { key: "Escape" });
  expect(screen.queryByRole("region")).toBeNull();
  expect(document.activeElement).toBe(search);
});

it("repositions after filtering moves a source and after resizing the viewport", () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  let top = 100;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      return (
        this.className === "side-submenu"
          ? { left: 0, right: 200, top: 0, bottom: 120 }
          : { left: 100, right: 200, top, bottom: top + 40 }
      ) as DOMRect;
    },
  );
  const row = (summary: string) => (
    <SideSubmenu label="A" summary={summary}>
      Branches
    </SideSubmenu>
  );
  const view = render(row("main"));
  fireEvent.click(screen.getByRole("button", { name: "A" }));
  const menu = screen.getByRole("region");
  expect(menu.style.top).toBe("100px");
  top = 60;
  view.rerender(row("topic"));
  expect(menu.style.top).toBe("60px");
  top = window.innerHeight - 60;
  fireEvent.resize(window);
  expect(menu.style.top).toBe(top - 80 + "px");
});
it("keeps click-only branches over siblings inside the triangle until an explicit click", () => {
  vi.stubGlobal("PointerEvent", MouseEvent);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      if (this.classList.contains("side-submenu"))
        return new DOMRect(406, 100, 250, 450);
      return new DOMRect(
        100,
        this.textContent?.includes("B") ? 140 : 100,
        300,
        40,
      );
    },
  );
  render(
    <SideSubmenuGroup>
      <SideSubmenu clickOnly label="A">
        <button>One</button>
      </SideSubmenu>
      <SideSubmenu clickOnly label="B">
        <button>Two</button>
      </SideSubmenu>
    </SideSubmenuGroup>,
  );
  const [a, b] = screen.getAllByRole("button");
  fireEvent.pointerEnter(a);
  expect(screen.queryByRole("region")).toBeNull();
  fireEvent.click(a, { detail: 1 });
  fireEvent.pointerEnter(b);
  fireEvent.pointerMove(b, { clientX: 240, clientY: 160 });
  expect(screen.getByRole("region", { name: "A" })).toBeTruthy();
  fireEvent.pointerDown(b);
  fireEvent.click(b, { detail: 1 });
  expect(screen.getByRole("region", { name: "B" })).toBeTruthy();
  fireEvent.pointerMove(document.body, { clientX: 12, clientY: 12 });
  expect(screen.queryByRole("region")).toBeNull();
});

it("omits the summary column when the trigger has only a name", () => {
  render(
    <SideSubmenu label="/repo/nested" displayLabel="nested">
      <button>Action</button>
    </SideSubmenu>,
  );
  const button = screen.getByRole("button", { name: "/repo/nested" });
  expect(button.querySelector(".submenu-summary")).toBeNull();
  expect(button.firstElementChild?.textContent).toBe("nested");
});
