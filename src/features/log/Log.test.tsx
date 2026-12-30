import { forgetState, restoreState } from "../../tabs";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@ui-test";
import { Log } from "./Log";
import { history } from "../../ipc/history";
import { openCommitDiff } from "../changes/DiffWindow";

vi.mock("../changes/DiffWindow", () => ({
  openCommitDiff: vi.fn().mockResolvedValue(undefined),
}));
afterEach(() => {
  cleanup();
  forgetState("test");
  vi.restoreAllMocks();
});
const roots = [
  {
    repoId: "repo",
    generation: "1",
    path: "/tmp/orbit",
    head: "abc",
    branch: "main",
    files: [],
  },
];
it("loads branch groups, filters history and opens file history", async () => {
  vi.spyOn(history, "branches").mockResolvedValue([
    {
      name: "main",
      refName: "refs/heads/main",
      oid: "abc",
      kind: "local",
      current: true,
    },
  ]);
  const log = vi.spyOn(history, "log").mockResolvedValue({
    commits: [
      {
        oid: "abc",
        parents: [],
        author: "Alice",
        email: "alice@example.org",
        timestamp: 0,
        subject: "First commit",
        refs: ["main"],
      },
    ],
    hasMore: false,
  });
  vi.spyOn(history, "details").mockResolvedValue({
    message: "First commit",
    files: [{ id: "one", path: "README", oldPath: null, status: "A" }],
  });
  vi.spyOn(history, "diff").mockResolvedValue({
    patch: "@@ -0,0 +1 @@\n+hello\n",
    message: null,
  });
  const open = vi.fn();
  render(<Log roots={roots} tabId="test" openHistory={open} />);
  const subject = await screen.findByText("First commit", {
    selector: ".log-subject",
  });
  const commit = subject.closest("button")!;
  expect(commit.hasAttribute("data-hint")).toBe(false);
  expect(commit.getAttribute("aria-description")).toContain(
    "alice@example.org",
  );
  expect(commit.querySelectorAll(".scroll-viewport")).toHaveLength(3);
  expect(commit.querySelector(".scroll-track .log-ref")?.textContent).toBe(
    "main",
  );
  expect(
    document.querySelectorAll(
      ".log-center .log-column-heading [role=separator]",
    ),
  ).toHaveLength(2);
  await screen.findByText("README");
  expect(history.diff).not.toHaveBeenCalled();
  expect(document.querySelector(".log-preview")).toBeNull();
  fireEvent.click(screen.getByLabelText("History README"));
  expect(open).toHaveBeenCalledWith("repo", "README");
  expect(screen.queryByLabelText("Author")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Filters" }));
  fireEvent.change(screen.getByLabelText("Author"), {
    target: { value: "Alice" },
  });
  await vi.waitFor(() =>
    expect(log).toHaveBeenLastCalledWith(
      "repo",
      expect.objectContaining({ author: "Alice" }),
    ),
  );
});

it("restores selection beyond the first page after docking", async () => {
  const make = (oid: string) => ({
    oid,
    parents: [],
    author: "A",
    timestamp: 1,
    subject: oid,
    email: "",
    refs: [],
  });
  vi.spyOn(history, "branches").mockResolvedValue([]);
  vi.spyOn(history, "details").mockResolvedValue({
    message: "Selected on page 2",
    files: [],
  });
  const log = vi
    .spyOn(history, "log")
    .mockResolvedValueOnce({
      commits: [make("first")],
      hasMore: true,
      cursor: "snapshot",
    })
    .mockResolvedValueOnce({
      commits: [make("second")],
      hasMore: false,
      cursor: "snapshot",
    });
  restoreState({
    tab: { id: "test", projectId: "repo", title: "Log", kind: "log" },
    state: { pageDepth: 2, logCommit: "second" },
  });
  render(<Log roots={roots} tabId="test" openHistory={() => {}} />);
  const row = await screen.findByText("second", { selector: ".log-subject" });
  expect(row.closest("button")?.getAttribute("aria-pressed")).toBe("true");
  expect(log).toHaveBeenLastCalledWith(
    "repo",
    expect.objectContaining({ cursor: "snapshot", skip: 1 }),
  );
});

it("uses one source list per root and retains branch filter context while searching", async () => {
  vi.spyOn(history, "branches").mockResolvedValue([
    {
      name: "topic",
      refName: "refs/heads/topic",
      oid: "abc",
      kind: "local",
      current: true,
    },
    {
      name: "origin/topic",
      refName: "refs/remotes/origin/topic",
      oid: "abc",
      kind: "remote",
      current: false,
    },
    {
      name: "other/unique",
      refName: "refs/remotes/other/unique",
      oid: "def",
      kind: "remote",
      current: false,
    },
    {
      name: "v1",
      refName: "refs/tags/v1",
      oid: "abc",
      kind: "tag",
      current: false,
    },
  ]);
  const log = vi
    .spyOn(history, "log")
    .mockResolvedValue({ commits: [], hasMore: false });
  render(<Log roots={roots} tabId="test" openHistory={() => {}} />);
  await vi.waitFor(() =>
    expect(
      document.querySelector('[data-hint="refs/heads/topic"]'),
    ).toBeTruthy(),
  );
  expect(
    document.querySelector('[data-hint="refs/remotes/origin/topic"]'),
  ).toBeNull();
  expect(
    document.querySelector('.branch-filter[aria-current="true"] .lucide-check'),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Remote" }));
  expect(
    document.querySelector('.branch-filter[aria-current="true"]'),
  ).toBeNull();
  fireEvent.click(
    document.querySelector<HTMLElement>(
      `[data-hint=${JSON.stringify("refs/remotes/other/unique")}]`,
    )!,
  );
  await vi.waitFor(() =>
    expect(log).toHaveBeenLastCalledWith(
      "repo",
      expect.objectContaining({ branch: "refs/remotes/other/unique" }),
    ),
  );
  fireEvent.change(screen.getByLabelText("Search branches"), {
    target: { value: "topic" },
  });
  expect(
    document.querySelector<HTMLElement>(
      `[data-hint=${JSON.stringify("refs/heads/topic")}]`,
    )!,
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Remote" }));
  expect(
    document.querySelector<HTMLElement>(
      `[data-hint=${JSON.stringify("refs/remotes/origin/topic")}]`,
    )!,
  ).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Search branches"), {
    target: { value: "unique" },
  });
  expect(
    document.querySelector<HTMLElement>(
      `[data-hint=${JSON.stringify("refs/remotes/other/unique")}]`,
    )!,
  ).toBeTruthy();
  expect(
    (screen.getByRole("button", { name: "Local" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  fireEvent.change(screen.getByLabelText("Search branches"), {
    target: { value: "missing" },
  });
  expect(screen.getByText("No branches")).toBeTruthy();
  expect(
    document.querySelector('[data-hint="refs/remotes/other/unique"]'),
  ).toBeNull();
  fireEvent.change(screen.getByLabelText("Search branches"), {
    target: { value: "" },
  });
  expect(
    document.querySelector<HTMLElement>(
      `[data-hint=${JSON.stringify("refs/heads/topic")}]`,
    )!,
  ).toBeTruthy();
  fireEvent.click(screen.getByText("Tags"));
  fireEvent.click(
    document.querySelector<HTMLElement>(
      `[data-hint=${JSON.stringify("refs/tags/v1")}]`,
    )!,
  );
  await vi.waitFor(() =>
    expect(log).toHaveBeenLastCalledWith(
      "repo",
      expect.objectContaining({ branch: "refs/tags/v1" }),
    ),
  );
});

it("selects disjoint commits and a range while retaining their individual trees", async () => {
  vi.spyOn(history, "branches").mockResolvedValue([]);
  vi.spyOn(history, "log").mockResolvedValue({
    commits: ["C", "B", "A"].map((oid, i) => ({
      oid,
      parents: i < 2 ? [["B", "A"][i]] : [],
      author: "Alice",
      email: "",
      timestamp: 3 - i,
      subject: `Commit ${oid}`,
      refs: [],
    })),
    hasMore: false,
  });
  vi.spyOn(history, "details").mockImplementation(async (_repo, oid) => ({
    message: `Commit ${oid}`,
    files: [
      {
        id: oid,
        path: "shared.txt",
        oldPath: null,
        status: oid === "A" ? "A" : oid === "C" ? "D" : "M",
      },
      ...(oid === "C"
        ? [{ id: "extra", path: "extra.txt", oldPath: null, status: "A" }]
        : []),
    ],
  }));
  vi.spyOn(history, "containing").mockResolvedValue([
    {
      kind: "tag",
      name: "release",
      refName: "refs/tags/release",
      current: false,
      oid: "B",
    },
  ]);
  const diff = vi.spyOn(history, "diff");
  render(
    <Log roots={roots} tabId="test" projectId="repo" openHistory={() => {}} />,
  );
  const c = await screen.findByText("Commit C", { selector: ".log-subject" });
  const a = screen.getByText("Commit A", { selector: ".log-subject" });
  await screen.findByText("extra.txt");
  fireEvent.click(screen.getByRole("button", { name: "View diff" }));
  expect(openCommitDiff).toHaveBeenLastCalledWith("repo", [
    expect.objectContaining({
      repoId: "repo",
      oid: "C",
      parent: "B",
      path: "shared.txt",
    }),
    expect.objectContaining({
      repoId: "repo",
      oid: "C",
      parent: "B",
      path: "extra.txt",
    }),
  ]);
  fireEvent.click(a, { ctrlKey: true });
  await screen.findByText("2 selected commits");
  expect(c.closest("button")?.dataset.selectedAfter).toBe("false");
  expect(a.closest("button")?.dataset.selectedBefore).toBe("false");
  await screen.findByRole("button", { name: "A · Commit A" });
  expect(screen.queryByRole("button", { name: "B · Commit B" })).toBeNull();
  expect(screen.getByLabelText("Commit message").textContent).toBe("Commit C");
  expect(document.querySelector(".root-heading .menu-text")?.textContent).toBe(
    "orbit",
  );
  expect(document.querySelector(".root-heading .ref-badge")?.textContent).toBe(
    "main",
  );
  expect(screen.getByText("HEAD abc")).toBeTruthy();
  expect(screen.getByText("release")).toBeTruthy();
  expect(history.containing).toHaveBeenLastCalledWith("repo", "C");
  expect(
    (screen.getByRole("button", { name: "View diff" }) as HTMLButtonElement)
      .disabled,
  ).toBe(false);
  fireEvent.click(c, { shiftKey: true });
  await screen.findByText("3 selected commits");
  await screen.findByRole("button", { name: "B · Commit B" });
  const b = screen.getByText("Commit B", { selector: ".log-subject" });
  expect(c.closest("button")?.dataset.selectedBefore).toBe("false");
  expect(c.closest("button")?.dataset.selectedAfter).toBe("true");
  expect(b.closest("button")?.dataset.selectedBefore).toBe("true");
  expect(b.closest("button")?.dataset.selectedAfter).toBe("true");
  expect(a.closest("button")?.dataset.selectedBefore).toBe("true");
  expect(a.closest("button")?.dataset.selectedAfter).toBe("false");
  const list = screen.getByLabelText("Commit history");
  list.scrollTo = vi.fn();
  fireEvent.keyDown(list, { key: "ArrowDown", shiftKey: true });
  expect(c.closest("button")?.getAttribute("aria-pressed")).toBe("false");
  expect(b.closest("button")?.dataset.selectedBefore).toBe("false");
  expect(b.closest("button")?.dataset.selectedAfter).toBe("true");
  expect(screen.getByRole("button", { name: "View diff" })).toBeTruthy();
  expect(diff).not.toHaveBeenCalled();
});

it("keeps the checkout branch beside the repository name while filtering another branch", async () => {
  const current = "feature/" + "long-current-branch-".repeat(7);
  vi.spyOn(history, "branches").mockResolvedValue([
    {
      name: "other",
      refName: "refs/heads/other",
      oid: "def",
      kind: "local",
      current: false,
    },
  ]);
  const log = vi.spyOn(history, "log").mockResolvedValue({
    commits: [],
    hasMore: false,
  });
  render(
    <Log
      roots={[{ ...roots[0], branch: current }]}
      tabId="test"
      openHistory={() => {}}
    />,
  );
  const heading = document.querySelector(".root-heading")!;
  const island = screen.getByRole("complementary", {
    name: "Repositories and Branches",
  });
  const search = screen.getByLabelText("Search branches");
  const sources = screen.getByRole("group", { name: "Branch source" });
  expect(island.querySelector("h3")).toBeNull();
  expect(
    heading.compareDocumentPosition(search) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(
    search.compareDocumentPosition(sources) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(
    island.querySelector(".log-root-header .branch-tools-open"),
  ).toBeTruthy();
  expect(heading.querySelector(".menu-text")?.textContent).toBe("orbit");
  const badge = heading.querySelector(".ref-badge")!;
  expect(badge.textContent).toBe(current);
  expect(badge.hasAttribute("data-hint")).toBe(false);
  expect(badge.hasAttribute("title")).toBe(false);
  expect(heading.hasAttribute("data-hint")).toBe(false);
  expect(heading.getAttribute("aria-description")).toBe("/tmp/orbit");
  const branch = await screen.findByText("other", {
    selector: ".branch-filter .menu-text",
  });
  fireEvent.click(branch);
  await vi.waitFor(() =>
    expect(log).toHaveBeenLastCalledWith(
      "repo",
      expect.objectContaining({ branch: "refs/heads/other" }),
    ),
  );
  expect(badge.textContent).toBe(current);
  expect(screen.getByText("HEAD abc")).toBeTruthy();
});

it.each([
  { head: "abc", branch: "detached abc" },
  { head: null, branch: "new-branch" },
])("shows the checkout label for $branch", ({ head, branch }) => {
  vi.spyOn(history, "branches").mockResolvedValue([]);
  vi.spyOn(history, "log").mockResolvedValue({ commits: [], hasMore: false });
  render(
    <Log
      roots={[{ ...roots[0], head, branch }]}
      tabId="test"
      openHistory={() => {}}
    />,
  );
  expect(document.querySelector(".root-heading .ref-badge")?.textContent).toBe(
    branch,
  );
});

it("measures the complete repository and branch line for scrolling", () => {
  vi.spyOn(history, "branches").mockResolvedValue([]);
  vi.spyOn(history, "log").mockResolvedValue({ commits: [], hasMore: false });
  let lineWidth = 340;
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
  const view = render(
    <Log roots={roots} tabId="test" openHistory={() => {}} />,
  );
  const heading = document.querySelector<HTMLElement>(".root-heading")!;
  const track = heading.querySelector(".scroll-track")!;
  expect(track.children).toHaveLength(3);
  expect(track.children[0].textContent).toBe("orbit");
  expect(track.children[1].matches("svg.lucide-git-branch")).toBe(true);
  expect(track.children[2].textContent).toBe("main");
  expect(
    heading.querySelector<HTMLElement>(".scroll-viewport")!.dataset.overflow,
  ).toBe("true");
  expect(
    heading
      .querySelector<HTMLElement>(".scroll-viewport")!
      .style.getPropertyValue("--scroll-travel"),
  ).toBe("-190px");
  lineWidth = 120;
  view.rerender(
    <Log
      roots={[{ ...roots[0], branch: "next" }]}
      tabId="test"
      openHistory={() => {}}
    />,
  );
  expect(
    heading.querySelector<HTMLElement>(".scroll-viewport")!.dataset.overflow,
  ).toBe("false");
  expect(
    heading
      .querySelector<HTMLElement>(".scroll-viewport")!
      .style.getPropertyValue("--scroll-travel"),
  ).toBe("0px");
  expect(heading.querySelector(".ref-badge")?.textContent).toBe("next");
});

it("keeps selected joins across both edges of the virtualized rows", async () => {
  const commits = Array.from({ length: 100 }, (_, index) => ({
    oid: `commit-${index}`,
    parents: index < 99 ? [`commit-${index + 1}`] : [],
    author: "Alice",
    email: "",
    timestamp: 100 - index,
    subject: `Commit ${index}`,
    refs: [],
  }));
  vi.spyOn(history, "branches").mockResolvedValue([]);
  vi.spyOn(history, "log").mockResolvedValue({ commits, hasMore: false });
  vi.spyOn(history, "details").mockResolvedValue({ message: "", files: [] });
  restoreState({
    tab: { id: "test", projectId: "repo", title: "Log", kind: "log" },
    state: {
      logMultiSelection: {
        keys: commits.map((commit) => commit.oid),
        anchor: commits[0].oid,
      },
    },
  });
  render(<Log roots={roots} tabId="test" openHistory={() => {}} />);
  const first = await screen.findByText("Commit 0", {
    selector: ".log-subject",
  });
  expect(first.closest("button")?.dataset.selectedBefore).toBe("false");
  const rendered = () => [
    ...document.querySelectorAll<HTMLButtonElement>(".log-row"),
  ];
  expect(rendered().at(-1)?.dataset.selectedAfter).toBe("true");
  fireEvent.scroll(screen.getByLabelText("Commit history"), {
    target: { scrollTop: 50 * 34 },
  });
  expect(rendered()[0].dataset.selectedBefore).toBe("true");
  expect(rendered().at(-1)?.dataset.selectedAfter).toBe("false");
  expect(rendered()[0].querySelector("svg")).toBeTruthy();
});

it("keeps history selection, favorites and branch operations independent in Branches", async () => {
  const branch = {
    name: "topic",
    refName: "refs/heads/topic",
    oid: "def",
    kind: "local" as const,
    current: false,
  };
  vi.spyOn(history, "branches").mockResolvedValue([branch]);
  const change = vi.spyOn(history, "changeBranch").mockResolvedValue();
  const log = vi
    .spyOn(history, "log")
    .mockResolvedValue({ commits: [], hasMore: false });
  const refresh = vi.fn().mockResolvedValue(undefined);
  render(
    <Log
      roots={roots}
      tabId="test"
      openHistory={vi.fn()}
      onBranchesChanged={refresh}
    />,
  );
  const label = await screen.findByRole("button", { name: "topic" });
  const star = screen.getByRole("button", { name: "Favorite branch topic" });
  const trigger = screen.getByRole("button", { name: "Actions for topic" });
  expect(label.closest(".branch-menu-row")).toBe(
    trigger.closest(".branch-menu-row"),
  );
  expect(
    star.compareDocumentPosition(trigger) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  fireEvent.click(star);
  expect(star.getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(label);
  await vi.waitFor(() =>
    expect(log).toHaveBeenLastCalledWith(
      "repo",
      expect.objectContaining({ branch: branch.refName }),
    ),
  );
  expect(change).not.toHaveBeenCalled();
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  expect(screen.getByRole("menuitem", { name: "Switch" })).toBe(
    document.activeElement,
  );
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(document.activeElement).toBe(trigger);
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole("menuitem", { name: "Switch" }));
  await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  expect(change).toHaveBeenCalledWith("repo", "1", "abc", "main", {
    kind: "switch",
    name: "topic",
    oid: "def",
  });
});

it("retains the selected commit while refocusing from a detached diff", async () => {
  vi.spyOn(history, "branches").mockResolvedValue([]);
  vi.spyOn(history, "log").mockResolvedValue({
    commits: [
      {
        oid: "abc",
        parents: [],
        author: "Alice",
        email: "",
        timestamp: 1,
        subject: "Original",
        refs: [],
      },
    ],
    hasMore: false,
  });
  vi.spyOn(history, "details").mockResolvedValue({
    message: "Original",
    files: [],
  });
  const props = { roots, tabId: "test", openHistory: vi.fn() };
  const page = render(<Log {...props} branchRevision={0} />);
  const pin = await screen.findByLabelText("Pin comparison base");
  page.rerender(<Log {...props} branchRevision={1} />);
  expect(screen.queryByLabelText("Pin comparison base")).toBe(pin);
  fireEvent.click(pin);
  expect(pin.getAttribute("aria-pressed")).toBe("true");
});
