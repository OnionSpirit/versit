import { beforeEach, afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { BranchMenu } from "./BranchMenu";
import { history, type Branch } from "../../ipc/history";
import { repositories } from "../../ipc/repository";
const root = {
  repoId: "root",
  generation: "1",
  head: "abc",
  branch: "main",
  path: "/tmp/project",
  files: [],
};
const child = { ...root, repoId: "child", path: "/tmp/project/child" };
const project = { repoId: "root", roots: [root, child], warnings: [] };
const branches: Branch[] = [
  {
    name: "main",
    refName: "refs/heads/main",
    oid: "abc",
    kind: "local",
    current: true,
  },
  {
    name: "feature",
    refName: "refs/heads/feature",
    oid: "def",
    kind: "local",
    current: false,
  },
];
beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.removeAttribute("open");
    },
  });
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    clear: () => storage.clear(),
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function setup(expand = true) {
  vi.spyOn(history, "branches").mockResolvedValue(branches);
  vi.spyOn(repositories, "refresh").mockResolvedValue(project);
  const update = vi.fn();
  const view = render(<BranchMenu project={project} update={update} />);
  const trigger = screen.getByRole("button", {
    name: "Repos",
  });
  expect(trigger.getAttribute("data-hint")).toBe(null);
  fireEvent.click(trigger);
  if (expand) {
    fireEvent.click(screen.getByRole("button", { name: child.path }));
  }
  return { update, rerender: view.rerender };
}
it("marks only the checked out branch as current", async () => {
  setup();
  const current = await screen.findByRole("button", { name: "main" });
  expect(current.getAttribute("aria-current")).toBe("true");
  expect(current.querySelector(".lucide-check")).toBeTruthy();
  expect(current.hasAttribute("disabled")).toBe(false);
  fireEvent.click(current);
  expect(
    screen.getByRole("menuitem", { name: "Switch" }).hasAttribute("disabled"),
  ).toBe(true);
  expect(current.dataset.hint).toBe("Current branch");
  expect(
    screen
      .getByRole("button", { name: "feature" })
      .hasAttribute("aria-current"),
  ).toBe(false);
});
it("labels the repository picker independently of the current branch", () => {
  const view = render(<BranchMenu project={project} update={vi.fn()} />);
  const button = screen.getByRole("button", { name: "Repos" });
  expect(button.textContent).toBe("Repos");
  expect(button.querySelector(".lucide-folders")).toBeTruthy();
  view.rerender(
    <BranchMenu
      project={{ ...project, roots: [{ ...root, branch: "feature" }, child] }}
      update={vi.fn()}
    />,
  );
  expect(button.textContent).toBe("Repos");
});
it("keeps tracking rows focused on repository names without branch tags", () => {
  setup(false);
  for (const entry of [root, child]) {
    const row = screen.getByRole("button", { name: entry.path });
    expect(row.textContent).not.toContain(entry.branch);
    expect(row.getAttribute("data-hint")).toBe(entry.path);
  }
});
it("switches a nested repository with its own snapshot", async () => {
  const change = vi.spyOn(history, "changeBranch").mockResolvedValue();
  const { update } = setup();
  const switches = await screen.findAllByRole("button", { name: "feature" });
  fireEvent.click(switches[0]);
  fireEvent.click(screen.getByRole("menuitem", { name: "Switch" }));
  await waitFor(() =>
    expect(change).toHaveBeenCalledWith("child", "1", "abc", "main", {
      kind: "switch",
      name: "feature",
      oid: "def",
    }),
  );
  await waitFor(() => expect(update).toHaveBeenCalledWith(project));
});
it("filters repository names separately from the visible repository's branches", async () => {
  setup(false);
  const repos = screen.getByPlaceholderText("Filter repos…");
  expect(repos.getAttribute("aria-label")).toBe("Search repositories");
  const filter = (input: HTMLElement, value: string) =>
    fireEvent.change(input, { target: { value } });
  filter(repos, "feature");
  expect(screen.queryByRole("button", { name: child.path })).toBeNull();
  expect(screen.getByText("No matching repositories")).toBeTruthy();
  filter(repos, "PROJ");
  expect(screen.queryByRole("button", { name: child.path })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: root.path }));
  const input = screen.getByPlaceholderText("Filter branches…");
  await screen.findByRole("button", { name: "feature" });
  filter(input, "FEA");
  expect(screen.queryByRole("button", { name: "main" })).toBeNull();
  expect(screen.getByRole("button", { name: "feature" })).toBeTruthy();
  expect((repos as HTMLInputElement).value).toBe("PROJ");
  fireEvent.keyDown(input, { key: "ArrowLeft" });
  expect(screen.getByDisplayValue("FEA")).toBe(input);
  filter(repos, "");
  fireEvent.click(screen.getByRole("button", { name: child.path }));
  expect(screen.getByRole("button", { name: "main" })).toBeTruthy();
  expect(
    (screen.getByPlaceholderText("Filter branches…") as HTMLInputElement).value,
  ).toBe("");
});
it("filters branches and restores focus on Escape", async () => {
  setup();
  await screen.findAllByRole("button", { name: "feature" });
  fireEvent.change(screen.getByRole("textbox", { name: "Search branches" }), {
    target: { value: "missing" },
  });
  expect(screen.queryByRole("button", { name: "feature" })).toBeNull();
  fireEvent(
    screen.getByRole("dialog", { name: "Repository branches" }),
    new Event("cancel", { bubbles: true, cancelable: true }),
  );
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "Repos" }),
  );
});
it("requires an explicit local name before checking out a remote branch", async () => {
  const change = vi.spyOn(history, "changeBranch").mockResolvedValue();
  branches.push({
    name: "origin/topic",
    refName: "refs/remotes/origin/topic",
    oid: "fed",
    kind: "remote",
    current: false,
  });
  try {
    setup();
    await screen.findByRole("button", { name: "Remote" });
    fireEvent.click(screen.getByRole("button", { name: "Remote" }));
    const buttons = await screen.findAllByRole("button", {
      name: "origin/topic",
    });
    fireEvent.click(buttons[0]);
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Check out as local branch…" }),
    );
    expect(change).not.toHaveBeenCalled();
    expect(
      (
        screen.getByRole("textbox", {
          name: "Local branch name",
        }) as HTMLInputElement
      ).value,
    ).toBe("topic");
    fireEvent.change(
      screen.getByRole("textbox", { name: "Local branch name" }),
      { target: { value: "main" } },
    );
    expect(
      (
        screen.getByRole("button", {
          name: "Create and switch",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    fireEvent.change(
      screen.getByRole("textbox", { name: "Local branch name" }),
      { target: { value: "local-topic" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Create and switch" }));
    await waitFor(() =>
      expect(change).toHaveBeenCalledWith("child", "1", "abc", "main", {
        kind: "checkoutRemote",
        name: "local-topic",
        oid: "fed",
        remoteRef: "refs/remotes/origin/topic",
      }),
    );
  } finally {
    branches.pop();
  }
});

it("preserves a branch operation error after refreshing the branch list", async () => {
  vi.spyOn(history, "changeBranch").mockRejectedValue(
    new Error("Git refused to switch"),
  );
  const { update, rerender } = setup();
  const buttons = await screen.findAllByRole("button", { name: "feature" });
  fireEvent.click(buttons[0]);
  fireEvent.click(screen.getByRole("menuitem", { name: "Switch" }));
  await screen.findByText("Git refused to switch");
  await waitFor(() => expect(update).toHaveBeenCalled());
  rerender(
    <BranchMenu project={{ ...project, branchRevision: 2 }} update={update} />,
  );
  await screen.findAllByRole("button", { name: "feature" });
  expect(screen.getByText("Git refused to switch")).toBeTruthy();
});

it("persists favorites for the selected working copy", async () => {
  setup();
  const toggles = await screen.findAllByRole("button", {
    name: "Favorite branch feature",
  });
  fireEvent.click(toggles[0]);
  expect(
    within(screen.getByRole("region", { name: child.path }))
      .getByRole("button", { name: "Favorite branch feature" })
      .getAttribute("aria-pressed"),
  ).toBe("true");
  expect(
    within(screen.getByRole("region", { name: child.path })).getByText(
      "Favorites",
    ),
  ).toBeTruthy();
  expect(screen.queryByRole("region", { name: root.path })).toBeNull();
  cleanup();
  setup();
  await screen.findAllByRole("button", { name: "feature" });
  const restored = within(
    screen.getByRole("region", { name: child.path }),
  ).getByRole("button", { name: "Favorite branch feature" });
  expect(restored.getAttribute("aria-pressed")).toBe("true");
});
it("records successful switches as recent for their working copy", async () => {
  vi.spyOn(history, "changeBranch").mockResolvedValue();
  setup();
  const switches = await screen.findAllByRole("button", { name: "feature" });
  fireEvent.click(switches[0]);
  fireEvent.click(screen.getByRole("menuitem", { name: "Switch" }));
  await waitFor(() =>
    expect(
      within(screen.getByRole("region", { name: child.path })).getByText(
        "Recent",
      ),
    ).toBeTruthy(),
  );
  expect(screen.queryByRole("region", { name: root.path })).toBeNull();
  const saved = JSON.parse(localStorage.getItem("versit.branch-menu.v1")!);
  const recent = document.querySelector(
    ".branch-source-section .branch-source-list",
  )!;
  expect(recent.querySelector("h3 .attached-join")).toBeNull();
  expect(recent.querySelector(".branch-source-results")).toBeTruthy();
  expect(saved["repo:" + child.repoId].recent).toEqual(["refs/heads/feature"]);
});

it("preserves another window's favorites when saving a new one", async () => {
  setup();
  const toggles = await screen.findAllByRole("button", {
    name: "Favorite branch feature",
  });
  localStorage.setItem(
    "versit.branch-menu.v1",
    JSON.stringify({
      [root.path]: { favorites: ["refs/heads/main"], recent: [] },
    }),
  );
  fireEvent.click(toggles[0]);
  const saved = JSON.parse(localStorage.getItem("versit.branch-menu.v1")!);
  expect(saved[root.path].favorites).toEqual(["refs/heads/main"]);
  expect(saved["repo:" + child.repoId].favorites).toEqual([
    "refs/heads/feature",
  ]);
});

it("shows repository entries and reveals branches only in their submenu", async () => {
  setup(false);
  await waitFor(() => expect(history.branches).toHaveBeenCalled());
  expect(screen.queryByRole("button", { name: "feature" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: child.path }));
  await screen.findByRole("button", { name: "feature" });
  expect(screen.queryByRole("region", { name: root.path })).toBeNull();
  const region = screen.getByRole("region", { name: child.path });
  fireEvent.keyDown(region, { key: "Escape" });
  expect(screen.queryByRole("region", { name: child.path })).toBeNull();
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: child.path }),
  );
});

it("stops tracking with the crossed eye, then moves the repository to Untracked after closing", async () => {
  vi.spyOn(history, "branches").mockResolvedValue(branches);
  const metadata = [
    {
      repoId: root.repoId,
      path: root.path,
      isRoot: true,
      tracked: true,
      available: true,
    },
    {
      repoId: child.repoId,
      path: child.path,
      isRoot: false,
      tracked: true,
      available: true,
    },
  ];
  const initial = { ...project, repositories: metadata };
  const stopped = {
    ...initial,
    roots: [root],
    repositories: metadata.map((entry) =>
      entry.isRoot ? entry : { ...entry, tracked: false },
    ),
  };
  const tracking = vi.fn().mockResolvedValue(undefined);
  const view = render(
    <BranchMenu project={initial} update={vi.fn()} onTracking={tracking} />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Repos" }));
  expect(
    screen.queryByRole("button", { name: "Stop tracking " + root.path }),
  ).toBeNull();
  fireEvent.click(
    screen.getByRole("button", { name: "Stop tracking " + child.path }),
  );
  await screen.findByRole("button", {
    name: "Track " + child.path,
  });
  view.rerender(
    <BranchMenu project={stopped} update={vi.fn()} onTracking={tracking} />,
  );
  expect(
    screen
      .getByRole("button", { name: "Track " + child.path })
      .querySelector(".lucide-eye-off"),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Track " + child.path }));
  await waitFor(() =>
    expect(tracking).toHaveBeenLastCalledWith([child.repoId], true, [
      child.repoId,
    ]),
  );
  view.rerender(
    <BranchMenu project={initial} update={vi.fn()} onTracking={tracking} />,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Stop tracking " + child.path }),
  );
  await screen.findByRole("button", {
    name: "Track " + child.path,
  });
  view.rerender(
    <BranchMenu project={stopped} update={vi.fn()} onTracking={tracking} />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Close branch menu" }));
  fireEvent.click(screen.getByRole("button", { name: "Repos" }));
  expect(screen.getByRole("heading", { name: "Tracked" })).toBeTruthy();
  const untracked = screen.getByRole("region", {
    name: "Untracked",
  });
  expect(
    within(untracked).getByRole("heading", { name: "Untracked" }),
  ).toBeTruthy();
  expect(
    screen.queryByRole("button", { name: "Track " + child.path }),
  ).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Expand Untracked" }));
  expect(
    screen
      .getByRole("button", { name: "Track " + child.path })
      .querySelector(".lucide-eye-off"),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Track " + child.path }));
  await waitFor(() =>
    expect(tracking).toHaveBeenLastCalledWith([child.repoId], true, []),
  );
});

it("keeps branch actions beside the star and omits empty upstream labels", async () => {
  setup();
  const item = (await screen.findAllByRole("button", { name: "feature" }))[0];
  expect(item.querySelector(".branch-upstream")).toBeNull();
  const row = item.closest(".branch-menu-row")!;
  expect(
    row
      .querySelector(".branch-row-action")
      ?.nextElementSibling?.matches(".branch-dropdown"),
  ).toBe(true);
  fireEvent.click(row.querySelector(".branch-dropdown")!);
  expect(screen.getByRole("menuitem", { name: "Switch" })).toBeTruthy();
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  fireEvent.click(screen.getByRole("button", { name: "Repos" }));
  expect(screen.queryByRole("dialog")).toBeNull();
});
it("offers only the tracking eye for an untracked repository", async () => {
  const { rerender, update } = setup(false);
  const known = {
    ...project,
    roots: [root],
    repositories: [root, child].map((item) => ({
      repoId: item.repoId,
      path: item.path,
      isRoot: item === root,
      tracked: item === root,
      available: true,
    })),
  };
  const track = vi.fn();
  const read = vi
    .spyOn(history, "knownBranches")
    .mockResolvedValue({ root: child, branches });
  const change = vi.spyOn(history, "changeKnownBranch").mockResolvedValue();
  rerender(<BranchMenu project={known} update={update} onTracking={track} />);
  expect(screen.queryByRole("button", { name: child.path })).toBeNull();
  fireEvent.change(screen.getByPlaceholderText("Filter repos…"), {
    target: { value: "CHILD" },
  });
  const row = screen.getByRole("group", { name: "child" });
  expect(within(row).getAllByRole("button")).toEqual([
    within(row).getByRole("button", { name: "Track " + child.path }),
  ]);
  fireEvent.click(within(row).getByText("child"));
  expect(read).not.toHaveBeenCalled();
  expect(change).not.toHaveBeenCalled();
  expect(track).not.toHaveBeenCalled();
  expect(screen.queryByRole("region", { name: child.path })).toBeNull();
});

it("keeps a flush left edge and space for the right curve on a wide trigger", () => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      return this.matches(".branch-picker")
        ? new DOMRect(420, 10, 360, 32)
        : new DOMRect();
    },
  );
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(400);
  setup(false);
  const popup = document.querySelector<HTMLDialogElement>(".branch-menu")!;
  const left = parseFloat(popup.style.left);
  expect(left).toBe(420);
  expect(popup.style.getPropertyValue("--trigger-width")).toBe("360px");
  expect(popup.style.getPropertyValue("--trigger-x")).toBe("0px");
  expect(popup.hasAttribute("data-flush-left")).toBe(true);
  expect(popup.hasAttribute("data-flush-right")).toBe(false);
  expect(left + popup.offsetWidth).toBeGreaterThanOrEqual(800);
});
it("creates a branch from the selected branch without switching HEAD", async () => {
  setup();
  const change = vi.spyOn(history, "changeBranch").mockResolvedValue();
  fireEvent.click(await screen.findByRole("button", { name: "feature" }));
  fireEvent.click(
    screen.getByRole("menuitem", { name: "New branch from here…" }),
  );
  const tile = screen.getByRole("dialog", { name: "Create branch" });
  fireEvent.change(within(tile).getByRole("textbox", { name: "Branch name" }), {
    target: { value: "new-topic" },
  });
  fireEvent.click(within(tile).getByRole("button", { name: "Create" }));
  await waitFor(() =>
    expect(change).toHaveBeenCalledWith("child", "1", "abc", "main", {
      kind: "create",
      name: "new-topic",
      oid: "def",
      switch: false,
    }),
  );
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: "Create branch" })).toBeNull(),
  );
});
it("keeps tracking navigation open across the protected area and closes on leaving it", () => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      return this.matches(".branch-picker")
        ? new DOMRect(100, 10, 160, 32)
        : new DOMRect(100, 41, 330, 400);
    },
  );
  setup(false);
  fireEvent.pointerMove(document.body, { clientX: 300, clientY: 460 });
  expect(
    screen.getByRole("dialog", { name: "Repository branches" }),
  ).toBeTruthy();
  fireEvent.pointerMove(document.body, { clientX: 0, clientY: 600 });
  expect(
    screen.queryByRole("dialog", { name: "Repository branches" }),
  ).toBeNull();
});

it("copies a branch with physical Ctrl+C", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  setup();
  const item = await screen.findByRole("button", { name: "feature" });
  fireEvent.keyDown(item, { ctrlKey: true, code: "KeyJ", key: "c" });
  expect(writeText).not.toHaveBeenCalled();
  fireEvent.keyDown(item, { ctrlKey: true, code: "KeyC", key: "с" });
  await screen.findByText("Branch name copied");
  expect(writeText).toHaveBeenCalledWith("feature");
});

it("selects a range and changes all selected repository visibility together", async () => {
  const second = { ...child, repoId: "second", path: "/tmp/project/second" };
  const metadata = [root, child, second].map((repo, index) => ({
    repoId: repo.repoId,
    path: repo.path,
    isRoot: index === 0,
    tracked: true,
    available: true,
  }));
  const batch = vi.fn().mockResolvedValue(undefined);
  render(
    <BranchMenu
      project={{
        ...project,
        roots: [root, child, second],
        repositories: metadata,
      }}
      update={vi.fn()}
      onTracking={batch}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Repos" }));
  const first = screen.getByRole("button", { name: child.path });
  fireEvent.click(first, { ctrlKey: true });
  expect(first.getAttribute("aria-expanded")).toBe("false");
  fireEvent.keyDown(screen.getByRole("button", { name: second.path }), {
    shiftKey: true,
    code: "Space",
    key: " ",
  });
  expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
  for (const entry of [child, second]) {
    const row = screen
      .getByRole("button", { name: entry.path })
      .closest(".repository-tracking-row");
    expect(row?.getAttribute("data-selected")).toBe("true");
  }
  const rootButton = screen.getByRole("button", { name: root.path });
  fireEvent.click(rootButton, { ctrlKey: true });
  expect(rootButton.closest("[data-selected]")).toBeNull();
  expect(rootButton.getAttribute("aria-expanded")).toBe("true");
  fireEvent.click(rootButton);
  expect(
    document.querySelectorAll(".repository-tracking-row[data-selected=true]"),
  ).toHaveLength(2);
  fireEvent.click(
    screen.getByRole("button", { name: "Stop tracking " + child.path }),
  );
  await waitFor(() =>
    expect(batch).toHaveBeenCalledWith(["child", "second"], false, []),
  );
  await screen.findByRole("button", { name: "Track " + second.path });
  fireEvent.click(screen.getByRole("button", { name: "Track " + second.path }));
  await waitFor(() =>
    expect(batch).toHaveBeenLastCalledWith(["child", "second"], true, [
      "child",
      "second",
    ]),
  );
  expect(batch).toHaveBeenCalledTimes(2);
});

it("sets a common target for a mixed selection and retains selections while filtering", async () => {
  const other = {
    repoId: "other",
    path: "/tmp/project/other",
    isRoot: false,
    tracked: false,
    available: true,
  };
  const metadata = [
    { ...root, isRoot: true, tracked: true, available: true },
    { ...child, isRoot: false, tracked: true, available: true },
    other,
  ];
  const tracking = vi.fn().mockResolvedValue(undefined);
  render(
    <BranchMenu
      project={{ ...project, repositories: metadata }}
      update={vi.fn()}
      onTracking={tracking}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Repos" }));
  fireEvent.click(screen.getByRole("button", { name: child.path }), {
    ctrlKey: true,
  });
  fireEvent.click(screen.getByRole("button", { name: "Expand Untracked" }));
  fireEvent.click(screen.getByText("other"), {
    ctrlKey: true,
  });
  expect(
    document.querySelectorAll(".repository-tracking-row[data-selected=true]"),
  ).toHaveLength(2);
  fireEvent.change(
    screen.getByRole("textbox", { name: "Search repositories" }),
    { target: { value: "other" } },
  );
  fireEvent.click(screen.getByRole("button", { name: "Track " + other.path }));
  await waitFor(() =>
    expect(tracking).toHaveBeenCalledWith(["other"], true, []),
  );
  expect(tracking).toHaveBeenCalledTimes(1);
});

it("retains selection and visibility when the grouped transition fails", async () => {
  const second = { ...child, repoId: "second", path: "/tmp/project/second" };
  const metadata = [root, child, second].map((repo, index) => ({
    ...repo,
    isRoot: index === 0,
    tracked: true,
    available: true,
  }));
  const batch = vi.fn().mockRejectedValue(new Error("Project changed"));
  render(
    <BranchMenu
      project={{
        ...project,
        roots: [root, child, second],
        repositories: metadata,
      }}
      update={vi.fn()}
      onTracking={batch}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Repos" }));
  for (const entry of [child, second])
    fireEvent.click(screen.getByRole("button", { name: entry.path }), {
      ctrlKey: true,
    });
  fireEvent.click(
    screen.getByRole("button", { name: "Stop tracking " + child.path }),
  );
  await screen.findByText("Project changed");
  for (const entry of [child, second]) {
    expect(
      screen
        .getByRole("button", { name: entry.path })
        .closest("[data-selected=true]"),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Stop tracking " + entry.path }),
    ).toBeTruthy();
  }
});

it("selects visible nested repositories and clears them with layout-independent shortcuts", async () => {
  const second = { ...child, repoId: "second", path: "/tmp/project/second" };
  const roots = [root, child, second];
  const repositories = roots.map((item, index) => ({
    ...item,
    isRoot: index === 0,
    tracked: true,
    available: true,
  }));
  const tracking = vi.fn().mockResolvedValue(undefined);
  render(
    <BranchMenu
      project={{ ...project, roots, repositories }}
      update={vi.fn()}
      onTracking={tracking}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Repos" }));
  expect(screen.queryByRole("button", { name: "Select all" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Clear selection" })).toBeNull();
  expect(screen.queryByText(/\d+ selected/)).toBeNull();
  const row = screen.getByRole("button", { name: child.path });
  fireEvent.keyDown(row, { ctrlKey: true, key: "ф", code: "KeyA" });
  expect(
    document.querySelectorAll(".repository-tracking-row[data-selected=true]"),
  ).toHaveLength(2);
  fireEvent.keyDown(row, {
    ctrlKey: true,
    shiftKey: true,
    key: "Ф",
    code: "KeyA",
  });
  expect(
    document.querySelectorAll(".repository-tracking-row[data-selected=true]"),
  ).toHaveLength(0);
  const search = screen.getByRole("textbox", { name: "Search repositories" });
  fireEvent.change(search, { target: { value: "child" } });
  expect(
    fireEvent.keyDown(search, { ctrlKey: true, key: "ф", code: "KeyA" }),
  ).toBe(true);
  expect(document.querySelectorAll("[data-selected=true]")).toHaveLength(0);
  fireEvent.keyDown(screen.getByRole("button", { name: child.path }), {
    ctrlKey: true,
    key: "a",
    code: "KeyA",
  });
  fireEvent.change(search, { target: { value: "" } });
  expect(
    document.querySelectorAll(".repository-tracking-row[data-selected=true]"),
  ).toHaveLength(1);
  fireEvent.click(
    screen.getByRole("button", { name: "Stop tracking " + second.path }),
  );
  await waitFor(() =>
    expect(tracking).toHaveBeenCalledWith(["second"], false, []),
  );
  expect(
    screen.getByRole("button", { name: "Stop tracking " + child.path }),
  ).toBeTruthy();
});

it("keeps repository selection shortcuts inside the row and out of its branch submenu", async () => {
  const repositories = [root, child].map((item, index) => ({
    ...item,
    isRoot: index === 0,
    tracked: true,
    available: true,
  }));
  render(
    <BranchMenu
      project={{ ...project, repositories }}
      update={vi.fn()}
      onTracking={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Repos" }));
  fireEvent.click(screen.getByRole("button", { name: child.path }));
  const search = await screen.findByRole("textbox", {
    name: "Search branches",
  });
  expect(
    fireEvent.keyDown(search, { shiftKey: true, key: " ", code: "Space" }),
  ).toBe(true);
  expect(
    fireEvent.keyDown(search, { ctrlKey: true, key: "ф", code: "KeyA" }),
  ).toBe(true);
  expect(
    document.querySelectorAll(".repository-tracking-row[data-selected=true]"),
  ).toHaveLength(0);
});

it("only opens a tracked repository with its separate shortcut", async () => {
  vi.spyOn(history, "branches").mockResolvedValue(branches);
  const open = vi.fn(() => {
    expect(document.querySelector("dialog.branch-menu[open]")).toBeNull();
  });
  render(
    <BranchMenu project={project} update={vi.fn()} onGoToRepository={open} />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Repos" }));
  const source = screen.getByRole("button", { name: child.path });
  fireEvent.click(source, { detail: 1 });
  expect(open).not.toHaveBeenCalled();
  expect(await screen.findByRole("region", { name: child.path })).toBeTruthy();
  fireEvent.click(source, { detail: 2 });
  fireEvent.doubleClick(source.querySelector("strong")!);
  expect(open).not.toHaveBeenCalled();
  expect(source.textContent).not.toContain("›");
  fireEvent.click(
    screen.getByRole("button", { name: "Go to repository tab " + child.path }),
  );
  expect(open).toHaveBeenCalledExactlyOnceWith(child.repoId);
  expect(
    screen.queryByRole("dialog", { name: "Repository branches" }),
  ).toBeNull();
});

it("keeps modified double clicks in repository selection and excludes eye controls", async () => {
  vi.spyOn(history, "branches").mockResolvedValue(branches);
  const open = vi.fn();
  const tracking = vi.fn().mockResolvedValue(undefined);
  const metadata = [root, child].map((entry, index) => ({
    ...entry,
    isRoot: index === 0,
    available: true,
    tracked: true,
  }));
  render(
    <BranchMenu
      project={{ ...project, repositories: metadata }}
      update={vi.fn()}
      onTracking={tracking}
      onGoToRepository={open}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Repos" }));
  const source = screen.getByRole("button", { name: child.path });
  fireEvent.click(source, { ctrlKey: true });
  fireEvent.doubleClick(source, { ctrlKey: true });
  expect(source.closest("[data-selected=true]")).toBeTruthy();
  fireEvent.doubleClick(
    screen.getByRole("button", { name: "Stop tracking " + child.path }),
  );
  expect(open).not.toHaveBeenCalled();
  expect(tracking).not.toHaveBeenCalled();
});

it("collapses Untracked on each opening, reveals search matches and excludes hidden rows from selection", async () => {
  vi.spyOn(history, "branches").mockResolvedValue(branches);
  const known = { ...child, repoId: "known", path: "/tmp/project/other" };
  const metadata = [root, child, known].map((entry, index) => ({
    ...entry,
    isRoot: index === 0,
    available: true,
    tracked: index < 2,
  }));
  const tracking = vi.fn().mockResolvedValue(undefined);
  const open = vi.fn();
  render(
    <BranchMenu
      project={{ ...project, repositories: metadata }}
      update={vi.fn()}
      onTracking={tracking}
      onGoToRepository={open}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Repos" }));
  const expand = screen.getByRole("button", { name: "Expand Untracked" });
  expect(expand.classList.contains("list-chevron")).toBe(true);
  expect(expand.getAttribute("aria-expanded")).toBe("false");
  expect(screen.queryByText("other")).toBeNull();
  fireEvent.keyDown(screen.getByRole("button", { name: child.path }), {
    ctrlKey: true,
    key: "ф",
    code: "KeyA",
  });
  fireEvent.click(expand);
  expect(
    screen
      .getByRole("button", { name: "Collapse Untracked" })
      .getAttribute("aria-expanded"),
  ).toBe("true");
  const source = screen.getByText("other");
  expect(source.closest("[data-selected]")).toBeNull();
  expect(
    screen.queryByRole("button", {
      name: "Go to repository tab " + known.path,
    }),
  ).toBeNull();
  fireEvent.doubleClick(source);
  expect(open).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Collapse Untracked" }));
  expect(screen.queryByText("other")).toBeNull();
  fireEvent.change(
    screen.getByRole("textbox", { name: "Search repositories" }),
    {
      target: { value: "other" },
    },
  );
  expect(screen.getByText("other")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Close branch menu" }));
  fireEvent.click(screen.getByRole("button", { name: "Repos" }));
  expect(screen.getByRole("button", { name: "Expand Untracked" })).toBeTruthy();
  expect(screen.queryByText("other")).toBeNull();
});
