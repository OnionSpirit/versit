import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { TabsBar } from "./TabsBar";
import type { Tab } from "../../tabs";
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const tabs: Tab[] = ["first", "detached", "second"].map((id) => ({
  id,
  title: id,
  projectId: "project",
  kind: "log",
  repoId: id,
}));
function setup() {
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
  const onReorder = vi.fn(),
    onOpen = vi.fn();
  render(
    <TabsBar
      tabs={tabs}
      active="first"
      detached={["detached"]}
      busy={false}
      pathFor={(tab) => "/tmp/" + tab.title}
      canClose={(tab) => tab.id !== "first"}
      onOpen={onOpen}
      onClose={vi.fn()}
      onDetach={vi.fn()}
      onReorder={onReorder}
    />,
  );
  return { onReorder, onOpen };
}
it("keeps detached entries in a separate menu and focuses their window through onOpen", () => {
  const { onOpen } = setup();
  expect(screen.queryByRole("button", { name: "Close first" })).toBeNull();
  expect(screen.getByRole("button", { name: "Close second" })).toBeTruthy();
  expect(document.querySelectorAll(".project-tab:not(.detached)").length).toBe(
    2,
  );
  fireEvent.click(screen.getByRole("button", { name: "Tabs menu" }));
  const menu = screen.getByRole("menu");
  expect(within(menu).getByText("Detached")).toBeTruthy();
  fireEvent.click(within(menu).getByRole("menuitem", { name: /detached/ }));
  expect(onOpen).toHaveBeenCalledWith(tabs[1]);
  expect(screen.queryByRole("menu")).toBeNull();
});
it("offers keyboard manual reordering without moving detached tabs", () => {
  const { onReorder } = setup();
  const button = screen.getByRole("button", { name: "Tabs menu" });
  vi.spyOn(button, "getBoundingClientRect").mockReturnValue(
    new DOMRect(innerWidth - 36, innerHeight - 39, 30, 30),
  );
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(390);
  fireEvent.click(button);
  const menu = screen.getByRole("menu");
  expect(menu.querySelector(":scope > .attached-join")).toBeTruthy();
  expect(menu.style.bottom).toBe("38px");
  expect(menu.hasAttribute("data-flush-right")).toBe(true);
  expect(menu.style.left).toBe(innerWidth - 396 + "px");
  const second = within(menu).getByRole("menuitem", { name: /second/ });
  second.focus();
  fireEvent.keyDown(second, { key: "ArrowUp", altKey: true, shiftKey: true });
  expect(onReorder).toHaveBeenCalledWith(["second", "first"]);
  fireEvent.keyDown(second, { key: "Escape" });
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "Tabs menu" }),
  );
});
it("offers strip keyboard reordering without activating another tab", () => {
  const { onReorder, onOpen } = setup();
  const first = screen.getByRole("button", { name: "first" });
  fireEvent.keyDown(first, { key: "ArrowRight", altKey: true, shiftKey: true });
  expect(onReorder).toHaveBeenCalledWith(["second", "first"]);
  expect(onOpen).not.toHaveBeenCalled();
  expect(first.closest(".project-tab")?.getAttribute("draggable")).toBeNull();
});
it("omits detached windows from the strip and hides the menu when tabs fit", () => {
  setup();
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(200);
  fireEvent(window, new Event("resize"));
  expect(screen.queryByRole("button", { name: "Tabs menu" })).toBeNull();
  expect(
    document.querySelector(".project-tab[data-tab-id=detached]"),
  ).toBeNull();
});

it("preserves full names in menu entries and closes when keyboard focus leaves", () => {
  setup();
  fireEvent.click(screen.getByRole("button", { name: "Tabs menu" }));
  const entry = screen.getByRole("menuitem", { name: "first · /tmp/first" });
  expect(entry.getAttribute("data-hint")).toBe("/tmp/first");
  const outside = screen.getByRole("button", { name: "Detach second" });
  fireEvent.blur(entry, { relatedTarget: outside });
  expect(screen.queryByRole("menu")).toBeNull();
});
it("slides along the strip and suppresses activation after a pointer reorder", () => {
  vi.stubGlobal("PointerEvent", MouseEvent);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      if (this.classList.contains("tab-strip"))
        return new DOMRect(0, 0, 500, 40);
      if (this.dataset.tabId === "first") return new DOMRect(0, 0, 210, 40);
      if (this.dataset.tabId === "second") return new DOMRect(215, 0, 210, 40);
      return new DOMRect(430, 0, 210, 40);
    },
  );
  const { onReorder, onOpen } = setup();
  const button = screen.getByRole("button", { name: "first" });
  fireEvent.pointerDown(button, { button: 0, clientX: 80 });
  fireEvent.pointerMove(button, { clientX: 280 });
  expect(onReorder).toHaveBeenCalledWith(["second", "first"]);
  expect(button.closest(".project-tab")?.classList.contains("sliding")).toBe(
    true,
  );
  fireEvent.pointerUp(button, { clientX: 280 });
  fireEvent.click(button);
  expect(onOpen).not.toHaveBeenCalled();
  expect(button.closest(".project-tab")?.classList.contains("active")).toBe(
    true,
  );
  vi.unstubAllGlobals();
});

it("updates the repository branch pill without replacing the name or file tabs", () => {
  const props = {
    tabs: [tabs[0], { ...tabs[2], kind: "file" as const }],
    active: "first",
    detached: [],
    busy: false,
    pathFor: (tab: Tab) => "/tmp/" + tab.title,
    canClose: () => true,
    onOpen: vi.fn(),
    onClose: vi.fn(),
    onDetach: vi.fn(),
    onReorder: vi.fn(),
  };
  const branch = "feature/" + "long-name-".repeat(15);
  const view = render(<TabsBar {...props} branchFor={() => branch} />);
  const track = screen.getByText("first").closest(".scroll-track");
  expect(track?.closest(".scroll-viewport")).toBeTruthy();
  expect(track?.lastElementChild).toBe(screen.getByText(branch));
  expect(screen.getByText(branch).classList.contains("tab-branch")).toBe(true);
  expect(screen.getByText(branch).getAttribute("data-hint")).toBeNull();
  expect(
    screen
      .getByText("first")
      .nextElementSibling?.matches("svg.lucide-git-branch"),
  ).toBe(true);
  expect(document.querySelectorAll(".tab-branch")).toHaveLength(1);
  view.rerender(<TabsBar {...props} branchFor={() => "main"} />);
  expect(screen.queryByText(branch)).toBeNull();
  expect(screen.getByText("main").classList.contains("tab-branch")).toBe(true);
  view.rerender(<TabsBar {...props} branchFor={() => undefined} />);
  expect(document.querySelector(".tab-branch")).toBeNull();
  expect(document.querySelector(".activate-tab .lucide-git-branch")).toBeNull();
});

it("places detach before the label and omits controls from the root repository", () => {
  const root: Tab = {
    id: "repo-project",
    title: "root",
    kind: "log",
    repoId: "project",
    projectId: "project",
  };
  const nested: Tab = {
    id: "repo-nested",
    title: "nested",
    kind: "log",
    repoId: "nested",
    projectId: "project",
  };
  const detach = vi.fn();
  render(
    <TabsBar
      tabs={[root, nested]}
      active={root.id}
      detached={[]}
      busy={false}
      pathFor={(tab) => tab.title}
      canClose={() => true}
      onOpen={vi.fn()}
      onClose={vi.fn()}
      onDetach={detach}
      onReorder={vi.fn()}
    />,
  );
  expect(screen.queryByRole("button", { name: "Detach root" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Close root" })).toBeNull();
  const button = screen.getByRole("button", { name: "Detach nested" });
  expect(button.nextElementSibling?.className).toBe("activate-tab");
  fireEvent.click(button);
  expect(detach).toHaveBeenCalledWith(nested);
});
it("shares vertical edges and reverses the rounded shoulders around the selection", () => {
  const onOpen = vi.fn();
  const props = {
    tabs,
    detached: [],
    busy: false,
    pathFor: (tab: Tab) => tab.title,
    canClose: () => true,
    onOpen,
    onClose: vi.fn(),
    onDetach: vi.fn(),
    onReorder: vi.fn(),
  };
  const view = render(<TabsBar {...props} active="first" />);
  const paths = () =>
    Array.from(document.querySelectorAll<SVGPathElement>(".footer-tab-fill"));
  expect(paths()).toHaveLength(3);
  view.rerender(<TabsBar {...props} active="common" />);
  expect(document.querySelector(".footer-tab-outline")).toBeNull();
  const ends = document.querySelectorAll(
    "linearGradient stop:first-child, linearGradient stop:last-child",
  );
  expect(ends.length).toBeGreaterThan(0);
  expect(
    [...ends].every((stop) => stop.getAttribute("stop-opacity") === "0"),
  ).toBe(true);
  view.rerender(<TabsBar {...props} active="first" />);
  const initial = paths().map((path) => path.getAttribute("d"));
  fireEvent.click(paths()[1]);
  expect(onOpen).toHaveBeenCalledWith(tabs[1]);
  view.rerender(<TabsBar {...props} active="detached" />);
  expect(paths()[0].getAttribute("d")).not.toBe(initial[0]);
  expect(paths()[1].getAttribute("d")).not.toBe(initial[1]);
  expect(paths()[2].getAttribute("d")).toBe(initial[2]);
  expect(document.querySelectorAll(".footer-tab-outline")).toHaveLength(1);
  expect(
    document.querySelector(".project-tab.active .footer-tab-outline"),
  ).toBeTruthy();
});

it("fades only idle separators into the footer", () => {
  setup();
  const idle = document.querySelector(".project-tab:not(.active)")!;
  const separator = idle.querySelector(".footer-tab-divider");
  expect(separator?.getAttribute("stroke")).toMatch(/^url\(#/);
  expect(
    idle
      .querySelector("linearGradient stop:last-child")
      ?.getAttribute("stop-opacity"),
  ).toBe("0");
  expect(
    document.querySelector(".footer-tab-outline")?.getAttribute("stroke"),
  ).toBe("var(--tab-line)");
});

it("keeps visible tabs free of hints while exposing full paths to assistive technology", () => {
  const view = render(
    <TabsBar
      tabs={tabs}
      active="first"
      detached={[]}
      busy={false}
      pathFor={(tab) => "/tmp/" + tab.title}
      branchFor={() => "feature/branch"}
      canClose={() => true}
      onOpen={vi.fn()}
      onClose={vi.fn()}
      onDetach={vi.fn()}
      onReorder={vi.fn()}
    />,
  );
  const strip = view.container.querySelector(".tab-strip")!;
  expect(
    strip.querySelector("[data-hint], [title], .tooltip-source"),
  ).toBeNull();
  const activate = strip.querySelector(".activate-tab")!;
  expect(activate.getAttribute("aria-description")).toBe("/tmp/first");
  expect(activate.textContent).toContain("first");
  expect(activate.textContent).toContain("feature/branch");
  expect(screen.getByRole("button", { name: "Detach first" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Close first" })).toBeTruthy();
});
