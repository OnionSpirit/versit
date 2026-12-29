import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { GlobalLog, ProjectBranches } from "./GlobalLog";
import { history } from "../../ipc/history";
import { openCommitDiff } from "../changes/DiffWindow";

vi.mock("../changes/DiffWindow", () => ({
  openCommitDiff: vi.fn().mockResolvedValue(undefined),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
function setup() {
  const roots = ["root", "nested"].map((repoId) => ({
    repoId,
    path: repoId === "root" ? "/tmp/main" : "/tmp/main/lib",
    head: "same",
    branch: "main",
    generation: "1",
    files: [],
  }));
  vi.spyOn(history, "branches").mockImplementation(async (id) => [
    {
      name: id + "-main",
      refName: "refs/heads/" + id + "-main",
      kind: "local",
      oid: "same",
      current: true,
    },
  ]);
  const log = vi.spyOn(history, "log").mockImplementation(async (id) => ({
    hasMore: false,
    commits: [
      {
        oid: "same",
        parents: [],
        timestamp: id === "root" ? 3 : 2,
        author: "author",
        email: "",
        refs: [],
        subject: "change " + id,
      },
    ],
  }));
  vi.spyOn(history, "details").mockResolvedValue({
    message: "",
    files: [{ id: "id", path: "a.txt", oldPath: null, status: "A" }],
  });
  const project = {
    repoId: "p",
    roots,
    warnings: [],
    repositories: [
      {
        repoId: "known",
        path: "/tmp/main/known",
        tracked: false,
        available: true,
        isRoot: false,
      },
    ],
  };
  const view = render(<GlobalLog project={project} openHistory={vi.fn()} />);
  return { log, view, project };
}
it("keeps identical commit and file IDs separate and drops stopped repositories", async () => {
  const { log, view, project } = setup();
  const timeline = within(screen.getByLabelText("Commit Graph"));
  fireEvent.click(
    await timeline.findByText("change nested", { selector: ".log-subject" }),
    {
      ctrlKey: true,
    },
  );
  await waitFor(() =>
    expect((screen.getByText("Show Diff") as HTMLButtonElement).disabled).toBe(
      false,
    ),
  );
  const selectedRows = [
    ...document.querySelectorAll<HTMLButtonElement>(
      '.global-timeline .log-row[aria-pressed="true"]',
    ),
  ];
  expect(selectedRows).toHaveLength(2);
  expect(selectedRows[0].dataset.selectedBefore).toBe("false");
  expect(selectedRows[0].dataset.selectedAfter).toBe("true");
  expect(selectedRows[1].dataset.selectedBefore).toBe("true");
  expect(selectedRows[1].dataset.selectedAfter).toBe("false");
  expect(screen.getByLabelText("Commit message").textContent).toBe(
    "change root",
  );
  expect(screen.getAllByText("a.txt")).toHaveLength(2);
  expect(log.mock.calls.map(([id]) => id)).toEqual(["root", "nested"]);
  view.rerender(
    <GlobalLog
      project={{ ...project, roots: project.roots.slice(0, 1) }}
      openHistory={vi.fn()}
    />,
  );
  await timeline.findByText("change root", { selector: ".log-subject" });
  expect(screen.queryByText("change nested")).toBeNull();
  await screen.findByText("a.txt");
  fireEvent.click(screen.getByRole("button", { name: "Show Diff" }));
  expect(openCommitDiff).toHaveBeenLastCalledWith("p", [
    expect.objectContaining({ repoId: "root", oid: "same", parent: null }),
  ]);
});
it("folds each repository independently and temporarily reveals branch search results", async () => {
  const { log } = setup();
  await screen.findByText("change nested", { selector: ".log-subject" });
  const panel = within(screen.getByLabelText("Branches"));
  expect(
    panel.getAllByRole("button", { name: /^Expand branches for / }),
  ).toHaveLength(2);
  expect(panel.getAllByLabelText("Viewing branch main")).toHaveLength(2);
  expect(panel.getAllByText("Displayed")).toHaveLength(2);
  expect(panel.queryByText("root-main")).toBeNull();
  const toggle = panel.getByRole("button", {
    name: "Expand branches for main",
  });
  log.mockClear();
  fireEvent.click(toggle);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  await panel.findByText("root-main");
  expect(panel.queryByText("nested-main")).toBeNull();
  const search = panel.getByLabelText("Search all branches");
  fireEvent.change(search, { target: { value: "nested" } });
  await panel.findByText("nested-main");
  fireEvent.change(search, { target: { value: "" } });
  expect(panel.queryByText("nested-main")).toBeNull();
  expect(panel.getByText("root-main")).toBeTruthy();
  fireEvent.click(
    panel.getByRole("button", { name: "Collapse branches for main" }),
  );
  expect(panel.queryByText("root-main")).toBeNull();
  expect(log).not.toHaveBeenCalled();
});
it("searches filtered repositories and opens the correct branch without changing tracking", async () => {
  const { log } = setup();
  const timeline = within(screen.getByLabelText("Commit Graph"));
  await timeline.findByText("change nested", { selector: ".log-subject" });
  expect(document.querySelector(".global-graph > header .log-head")).toBeNull();
  expect(
    [
      ...document.querySelectorAll(
        ".project-branches .root-heading .ref-badge",
      ),
    ].map((b) => b.textContent),
  ).toEqual(["main", "main"]);
  fireEvent.click(timeline.getByRole("button", { name: "lib" }));
  await timeline.findByText("change root", { selector: ".log-subject" });
  expect(timeline.queryByText("change nested")).toBeNull();
  fireEvent.change(screen.getByLabelText("Search all branches"), {
    target: { value: "nested-main" },
  });
  const match = await screen.findByText("nested-main");
  expect(screen.queryByText("Displayed")).toBeNull();
  fireEvent.click(match);
  expect(screen.getByLabelText("Viewing branch nested-main")).toBeTruthy();
  await waitFor(() =>
    expect(log).toHaveBeenCalledWith(
      "nested",
      expect.objectContaining({ branch: "refs/heads/nested-main" }),
    ),
  );
  await timeline.findByText("change nested", { selector: ".log-subject" });
});
it("shows the viewed branch below the checkout heading and keeps it visible when folded", async () => {
  const topic = "origin/feature/" + "long-branch-name-".repeat(8);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(
    function (this: HTMLElement) {
      return this.classList.contains("scroll-viewport") ? 140 : 0;
    },
  );
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(
    function (this: HTMLElement) {
      return this.textContent === topic ? 400 : 100;
    },
  );
  const { log, view, project } = setup();
  vi.mocked(history.branches).mockResolvedValue([
    {
      name: "main",
      refName: "refs/heads/main",
      kind: "local",
      oid: "same",
      current: true,
    },
    {
      name: topic,
      refName: "refs/remotes/" + topic,
      kind: "remote",
      oid: "other",
      current: false,
    },
  ]);
  view.rerender(
    <GlobalLog
      project={{ ...project, branchRevision: 2 }}
      openHistory={vi.fn()}
    />,
  );
  const panel = within(screen.getByLabelText("Branches"));
  fireEvent.click(
    panel.getByRole("button", { name: "Expand branches for main" }),
  );
  fireEvent.click(await panel.findByRole("button", { name: "Remote" }));
  fireEvent.click(panel.getByRole("button", { name: topic }));
  await waitFor(() =>
    expect(log).toHaveBeenCalledWith(
      "root",
      expect.objectContaining({ branch: "refs/remotes/" + topic }),
    ),
  );
  const badge = panel.getByLabelText("Viewing branch " + topic);
  expect(badge.previousElementSibling?.textContent).toBe("Displayed");
  expect(badge.parentElement?.querySelector("svg")).toBeNull();
  expect(badge.textContent).toBe(topic);
  expect(badge.hasAttribute("data-hint")).toBe(false);
  expect(
    badge.querySelector<HTMLElement>(".scroll-viewport")!.dataset.overflow,
  ).toBe("true");
  expect(
    badge
      .querySelector<HTMLElement>(".scroll-viewport")!
      .style.getPropertyValue("--scroll-travel"),
  ).toBe("-260px");
  const island = badge.closest(".log-repository")!;
  expect(island.getAttribute("data-included")).toBe("true");
  expect(
    island.querySelector(".root-heading")?.getAttribute("aria-pressed"),
  ).toBe("false");
  expect(island.querySelector(".root-heading .ref-badge")?.textContent).toBe(
    "main",
  );
  expect(
    island.querySelector(".log-root-header + .log-viewed-branch"),
  ).toBeTruthy();
  fireEvent.click(
    panel.getByRole("button", { name: "Collapse branches for main" }),
  );
  expect(panel.getByLabelText("Viewing branch " + topic)).toBe(badge);
  expect(badge.closest("[hidden]")).toBeNull();
  fireEvent.click(
    panel.getByRole("button", { name: "Expand branches for main" }),
  );
  fireEvent.click(panel.getByRole("button", { name: "Local" }));
  fireEvent.click(panel.getByRole("button", { name: "main" }));
  expect(panel.getAllByLabelText("Viewing branch main")).toHaveLength(2);
  expect(island.querySelector(".log-viewed-branch .ref-badge")).toBe(badge);
  expect(badge.textContent).toBe("main");
  expect(
    badge.querySelector<HTMLElement>(".scroll-viewport")!.dataset.overflow,
  ).toBe("false");
  expect(
    badge
      .querySelector<HTMLElement>(".scroll-viewport")!
      .style.getPropertyValue("--scroll-travel"),
  ).toBe("0px");
  expect(panel.queryByLabelText("Viewing branch " + topic)).toBeNull();
  await waitFor(() =>
    expect(log).toHaveBeenCalledWith(
      "root",
      expect.objectContaining({ branch: "refs/heads/main" }),
    ),
  );
});
it("shows a branch named null when the checkout has a detached HEAD", async () => {
  const { project, view } = setup();
  vi.mocked(history.branches).mockResolvedValue([
    {
      name: "null",
      refName: "refs/heads/null",
      kind: "local",
      oid: "other",
      current: false,
    },
  ]);
  view.unmount();
  render(
    <GlobalLog
      project={{
        ...project,
        roots: [{ ...project.roots[0], branch: "detached abc" }],
      }}
      target={{ repoId: "root", branch: "refs/heads/null" }}
      openHistory={vi.fn()}
    />,
  );
  const badge = await screen.findByLabelText("Viewing branch null");
  expect(badge.textContent).toBe("null");
  expect(
    badge.closest(".log-repository")?.querySelector(".root-heading .ref-badge")
      ?.textContent,
  ).toBe("detached abc");
});
it("isolates a repository with Ctrl-click and restores all on the second Ctrl-click", async () => {
  const { log } = setup();
  const timeline = within(screen.getByLabelText("Commit Graph"));
  await timeline.findByText("change nested", { selector: ".log-subject" });
  const root = timeline.getByRole("button", { name: "main" });
  const nested = timeline.getByRole("button", { name: "lib" });
  log.mockClear();
  fireEvent.click(nested, { ctrlKey: true });
  await timeline.findByText("change nested", { selector: ".log-subject" });
  await waitFor(() =>
    expect(
      timeline.queryByText("change root", { selector: ".log-subject" }),
    ).toBeNull(),
  );
  expect(root.getAttribute("aria-pressed")).toBe("false");
  expect(nested.getAttribute("aria-pressed")).toBe("true");
  expect(log.mock.calls.map(([id]) => id)).toEqual(["nested"]);
  expect(screen.getByLabelText("Commit message").textContent).toBe(
    "change nested",
  );
  fireEvent.click(nested, { ctrlKey: true });
  expect(nested.getAttribute("aria-pressed")).toBe("true");
  expect(root.getAttribute("aria-pressed")).toBe("true");
  await timeline.findByText("change root", { selector: ".log-subject" });
  fireEvent.click(nested, { ctrlKey: true });
  expect(root.getAttribute("aria-pressed")).toBe("false");
  await timeline.findByText("change nested", { selector: ".log-subject" });
  log.mockClear();
  fireEvent.click(root, { ctrlKey: true });
  await timeline.findByText("change root", { selector: ".log-subject" });
  expect(
    timeline.queryByText("change nested", { selector: ".log-subject" }),
  ).toBeNull();
  expect(root.getAttribute("aria-pressed")).toBe("true");
  expect(nested.getAttribute("aria-pressed")).toBe("false");
  expect(log.mock.calls.map(([id]) => id)).toEqual(["root"]);
  expect(root.getAttribute("aria-description")).toContain("Ctrl+click");
  fireEvent.click(nested);
  await timeline.findByText("change nested", { selector: ".log-subject" });
  expect(root.getAttribute("aria-pressed")).toBe("true");
  expect(nested.getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(root);
  await timeline.findByText("change nested", { selector: ".log-subject" });
  expect(root.getAttribute("aria-pressed")).toBe("false");
  expect(
    timeline.queryByText("change root", { selector: ".log-subject" }),
  ).toBeNull();
});
it("shows Repos only on overflow and keeps all tracked repositories selectable from one menu", async () => {
  let available = 200;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      const width = this.matches(".log-repo-space")
        ? available
        : this.matches(".log-repo-items")
          ? 200
          : 0;
      return new DOMRect(0, 0, width, 32);
    },
  );
  setup();
  const graph = within(screen.getByLabelText("Commit Graph"));
  await graph.findByText("change nested", { selector: ".log-subject" });
  const repos = () => graph.queryByRole("button", { name: "Repos" });
  expect(repos()).toBeNull();
  available = 199;
  fireEvent.resize(window);
  const trigger = repos()!;
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  const menu = graph.getByRole("menu", { name: "Repositories" });
  expect(menu.querySelector(":scope > .attached-join")).toBeTruthy();
  const choices = within(menu).getAllByRole("menuitemcheckbox");
  expect(choices.map((el) => el.getAttribute("aria-label"))).toEqual([
    "main",
    "lib",
  ]);
  expect(document.activeElement).toBe(choices[0]);
  fireEvent.keyDown(choices[0], { key: "End" });
  expect(document.activeElement).toBe(choices[1]);
  fireEvent.click(choices[1], { ctrlKey: true });
  expect(choices[0].getAttribute("aria-checked")).toBe("false");
  expect(
    graph.getByRole("button", { name: "main" }).getAttribute("aria-pressed"),
  ).toBe("false");
  await graph.findByText("change nested", { selector: ".log-subject" });
  expect(graph.queryByText("change root")).toBeNull();
  fireEvent.click(choices[1], { ctrlKey: true });
  await graph.findByText("change root", { selector: ".log-subject" });
  expect(
    choices.every((el) => el.getAttribute("aria-checked") === "true"),
  ).toBe(true);
  fireEvent.click(choices[1]);
  expect(choices[1].getAttribute("aria-checked")).toBe("false");
  fireEvent.keyDown(choices[1], { key: "Escape" });
  expect(document.activeElement).toBe(trigger);
  expect(graph.queryByRole("menu")).toBeNull();
  fireEvent.click(trigger);
  expect(graph.getAllByRole("menuitemcheckbox")).toHaveLength(2);
  fireEvent.keyDown(document.activeElement!, { key: "Tab", shiftKey: true });
  expect(document.activeElement).toBe(trigger);
  expect(graph.queryByRole("menu")).toBeNull();
  fireEvent.click(trigger);
  available = 200;
  fireEvent.resize(window);
  expect(repos()).toBeNull();
  expect(graph.queryByRole("menu")).toBeNull();
  expect(
    graph.getByRole("button", { name: "lib" }).getAttribute("aria-pressed"),
  ).toBe("false");
});
it("keeps successful histories and branch lists if one repository fails", async () => {
  const { log, project, view } = setup();
  fireEvent.click(
    screen.getByRole("button", { name: "Expand branches for lib" }),
  );
  await screen.findByText("nested-main");
  log.mockRejectedValueOnce("Log unavailable");
  vi.mocked(history.branches).mockRejectedValueOnce("Refs unavailable");
  view.rerender(
    <GlobalLog
      project={{ ...project, branchRevision: 1 }}
      openHistory={vi.fn()}
    />,
  );
  await screen.findByText(/Log unavailable/);
  await screen.findByText(/Refs unavailable/);
  expect(screen.getByText("nested-main")).toBeTruthy();
  expect(
    screen.getByText("change nested", { selector: ".log-subject" }),
  ).toBeTruthy();
});

it("keeps the checkout heading together while filtering and updates its complete scrolling line", async () => {
  const { project, view } = setup();
  view.unmount();
  const choose = vi.fn();
  let lineWidth = 390;
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(
    function (this: HTMLElement) {
      return this.classList.contains("scroll-viewport") ? 150 : 0;
    },
  );
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(
    function (this: HTMLElement) {
      return this.classList.contains("scroll-track") ? lineWidth : 0;
    },
  );
  const root = {
    ...project.roots[0],
    path: "/tmp/a-long-repository",
    branch: "feature/a-long-checkout-branch",
  };
  const branches = render(
    <ProjectBranches roots={[root]} revision="1" onChoose={choose} />,
  );
  expect(screen.queryByText("Displayed")).toBeNull();
  const heading = document.querySelector<HTMLElement>(".root-heading")!;
  const line = heading.querySelector(".scroll-track")!;
  expect(line.children).toHaveLength(3);
  expect(line.children[0].textContent).toBe("a-long-repository");
  expect(line.children[1].matches("svg.lucide-git-branch")).toBe(true);
  expect(line.children[2].textContent).toBe(root.branch);
  expect(heading.querySelector(".ref-badge svg")).toBeNull();
  expect(
    heading.querySelector<HTMLElement>(".scroll-viewport")!.dataset.overflow,
  ).toBe("true");
  expect(
    heading
      .querySelector<HTMLElement>(".scroll-viewport")!
      .style.getPropertyValue("--scroll-travel"),
  ).toBe("-240px");
  const current = (await screen.findByText("root-main")).closest("button")!;
  expect(current.getAttribute("aria-current")).toBe("true");
  expect(current.querySelector(".lucide-check")).toBeTruthy();
  fireEvent.click(current);
  expect(choose).toHaveBeenLastCalledWith("root", "refs/heads/root-main");
  expect(line.children[2].textContent).toBe(root.branch);
  fireEvent.click(heading);
  expect(choose).toHaveBeenLastCalledWith("root", "");
  lineWidth = 100;
  branches.rerender(
    <ProjectBranches
      roots={[{ ...root, path: "/tmp/short", branch: "next" }]}
      revision="2"
      onChoose={choose}
    />,
  );
  expect(
    heading.querySelector<HTMLElement>(".scroll-viewport")!.dataset.overflow,
  ).toBe("false");
  expect(line.children[0].textContent).toBe("short");
  expect(line.children[2].textContent).toBe("next");
  expect(heading.getAttribute("aria-description")).toBe("/tmp/short");
});
it("keeps the readable selection when another revision cannot be loaded", async () => {
  setup();
  await screen.findByText("a.txt");
  vi.mocked(history.details).mockRejectedValueOnce("Missing revision");
  fireEvent.click(
    screen.getByText("change nested", { selector: ".log-subject" }),
    { ctrlKey: true },
  );
  await screen.findByText(/Missing revision/);
  await screen.findByText("a.txt");
  expect((screen.getByText("Show Diff") as HTMLButtonElement).disabled).toBe(
    true,
  );
});
it("refocuses the tip on repeated selection of a branch", async () => {
  setup();
  fireEvent.click(
    screen.getByRole("button", { name: "Expand branches for lib" }),
  );
  const branch = await screen.findByText("nested-main");
  fireEvent.click(branch);
  const root = await screen.findByText("change root", {
    selector: ".log-subject",
  });
  fireEvent.click(root);
  expect(root.closest("button")?.getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(branch);
  await waitFor(() =>
    expect(
      screen
        .getByText("change nested", { selector: ".log-subject" })
        .closest("button")
        ?.getAttribute("aria-pressed"),
    ).toBe("true"),
  );
});

it("applies the same filters to every visible repository", async () => {
  const { log } = setup();
  await screen.findByText("a.txt");
  fireEvent.click(screen.getByRole("button", { name: "Filters" }));
  fireEvent.change(screen.getByLabelText("Author"), {
    target: { value: "Lin" },
  });
  await waitFor(() => {
    for (const id of ["root", "nested"])
      expect(log).toHaveBeenCalledWith(
        id,
        expect.objectContaining({ author: "Lin" }),
      );
  });
});

it("never keeps the previous repository's tags while loading the same hash in another repository", async () => {
  const membership = vi
    .spyOn(history, "containing")
    .mockResolvedValueOnce([
      {
        kind: "tag",
        name: "release",
        refName: "refs/tags/release",
        oid: "same",
        current: false,
      },
    ])
    .mockImplementation(() => new Promise(() => {}));
  setup();
  await screen.findByText("release");
  fireEvent.click(
    screen.getByText("change nested", { selector: ".log-subject" }),
  );
  expect(membership).toHaveBeenLastCalledWith("nested", "same");
  expect(screen.queryByText("release")).toBeNull();
});
