import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Navigation, type NavigationProps } from "./Navigation";
import { ProjectMenu } from "./ProjectMenu";
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const recent = [{ id: "one", path: "/tmp/project", nested: [], warnings: [] }];
const props: NavigationProps = {
  mode: "screen",
  recent,
  busy: false,
  localAvailable: true,
  choose: vi.fn(),
  create: vi.fn(),
};
it("shares opening, creation and recent actions between screen and tile", () => {
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    },
  });
  const choose = vi.fn(),
    create = vi.fn(),
    close = vi.fn();
  const view = render(
    <Navigation {...props} choose={choose} create={create} />,
  );
  fireEvent.click(screen.getByRole("button", { name: /Open folder/ }));
  expect(choose).toHaveBeenLastCalledWith(null);
  view.rerender(
    <Navigation
      {...props}
      mode="tile"
      choose={choose}
      create={create}
      close={close}
      currentProject="active"
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: /Clone/ }));
  expect(create).toHaveBeenLastCalledWith("clone");
  fireEvent.click(
    screen.getByRole("button", { name: /project.*\/tmp\/project/ }),
  );
  expect(choose).toHaveBeenLastCalledWith("one");
  fireEvent.click(screen.getByRole("button", { name: /Return to project/ }));
  expect(close).toHaveBeenCalledOnce();
});
it("opens project menu with keyboard navigation and returns focus on Escape", () => {
  const onOpen = vi.fn();
  render(
    <ProjectMenu
      title="project"
      recent={recent}
      busy={false}
      choose={vi.fn()}
      navigate={vi.fn()}
      onOpen={onOpen}
    />,
  );
  const trigger = screen.getByRole("button", { name: "Projects · project" });
  vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue(
    new DOMRect(155, 12, 132, 34),
  );
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(360);
  expect(trigger.hasAttribute("data-hint")).toBe(false);
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  const popup = screen.getByRole("menu");
  expect(popup.querySelector(":scope > .attached-join")).toBeTruthy();
  expect(popup.style.top).toBe("45px");
  expect(popup.style.left).toBe("155px");
  expect(popup.hasAttribute("data-flush-left")).toBe(true);
  expect(popup.hasAttribute("data-flush-right")).toBe(false);
  expect(popup.style.getPropertyValue("--trigger-width")).toBe("132px");
  expect(onOpen).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(
    screen.getByRole("menuitem", { name: /project/ }),
  );
  fireEvent.keyDown(screen.getByRole("menu"), { key: "End" });
  expect(document.activeElement).toBe(
    screen.getByRole("menuitem", { name: "Open…" }),
  );
  fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
  expect(screen.queryByRole("menu")).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

it("closes the native tile before notifying its parent", () => {
  const nativeClose = vi.fn(function (this: HTMLDialogElement) {
    this.removeAttribute("open");
  });
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    value: nativeClose,
  });
  const close = vi.fn(() =>
    expect(
      screen.getByRole("dialog", { hidden: true }).hasAttribute("open"),
    ).toBe(false),
  );
  render(<Navigation {...props} mode="tile" close={close} />);
  fireEvent.click(screen.getByRole("button", { name: "Close navigation" }));
  expect(nativeClose).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
});
it("preserves a recent project's focused row across refreshed ids", () => {
  const view = render(
    <ProjectMenu
      title="project"
      recent={recent}
      busy={false}
      choose={vi.fn()}
      navigate={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Projects · project" }));
  view.rerender(
    <ProjectMenu
      title="project"
      recent={[{ ...recent[0], id: "fresh" }]}
      busy={false}
      choose={vi.fn()}
      navigate={vi.fn()}
    />,
  );
  expect(document.activeElement).toBe(
    screen.getByRole("menuitem", { name: /project/ }),
  );
});
it("revokes remembered trust independently from opening a recent project", () => {
  const choose = vi.fn(),
    revoke = vi.fn();
  render(
    <Navigation
      {...props}
      recent={[{ ...recent[0], remembered: true }]}
      choose={choose}
      onRevokeTrust={revoke}
    />,
  );
  fireEvent.click(
    screen.getByRole("button", {
      name: "Forget trusted folder /tmp/project",
    }),
  );
  expect(revoke).toHaveBeenCalledWith("one");
  expect(choose).not.toHaveBeenCalled();
});
it("keeps Open and Close below the scrollable recent projects", () => {
  const closeProject = vi.fn();
  render(
    <ProjectMenu
      title="project"
      recent={Array.from({ length: 7 }, (_, i) => ({
        ...recent[0],
        id: String(i),
        path: "/tmp/project-" + i,
      }))}
      busy={false}
      choose={vi.fn()}
      navigate={vi.fn()}
      closeProject={closeProject}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Projects · project" }));
  const items = screen.getAllByRole("menuitem");
  expect(items).toHaveLength(9);
  expect(items.slice(-2).map((item) => item.textContent)).toEqual([
    "Open…",
    "Close Project",
  ]);
  expect(items[0].parentElement?.contains(items[7])).toBe(false);
  fireEvent.keyDown(screen.getByRole("menu"), { key: "End" });
  expect(document.activeElement).toBe(items[8]);
  fireEvent.keyDown(screen.getByRole("menu"), { key: "ArrowDown" });
  expect(document.activeElement).toBe(items[0]);
  fireEvent.click(screen.getByRole("menuitem", { name: "Close Project" }));
  expect(closeProject).toHaveBeenCalledOnce();
  expect(screen.queryByRole("menu")).toBeNull();
});

it("keeps full project names accessible and closes when focus leaves the menu", () => {
  const path = "/tmp/" + "long-project-name-".repeat(16);
  render(
    <>
      <ProjectMenu
        title="project"
        recent={[{ ...recent[0], path }]}
        busy={false}
        choose={vi.fn()}
        navigate={vi.fn()}
        currentPath={path}
      />
      <button>Other action</button>
    </>,
  );
  const trigger = screen.getByRole("button", { name: "Projects · project" });
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  const entry = screen.getByRole("menuitem", {
    name: path.split("/").pop() + " · " + path,
  });
  expect(entry.getAttribute("data-hint")).toBe(path);
  expect(entry.getAttribute("aria-current")).toBe("page");
  const other = screen.getByRole("button", { name: "Other action" });
  fireEvent.blur(entry, { relatedTarget: other });
  expect(screen.queryByRole("menu")).toBeNull();
});
