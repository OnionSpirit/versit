import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  act,
} from "@testing-library/react";
import { Outgoing } from "./Outgoing";
import { history, type Commit, type Details } from "../../ipc/history";
import { openCommitDiff } from "../changes/DiffWindow";
vi.mock("../changes/DiffWindow", () => ({
  openCommitDiff: vi.fn().mockResolvedValue(undefined),
}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});
const root = {
  repoId: "repo",
  path: "/tmp/repo",
  head: "C",
  generation: "1",
  branch: "main",
  files: [],
};
const commits: Commit[] = ["C", "B", "A"].map((oid, index) => ({
  oid,
  parents: index < 2 ? [["B", "A"][index]] : [],
  author: "Test",
  email: "",
  timestamp: 3 - index,
  subject: "Commit " + oid,
  refs: [],
}));
function setup(
  values = commits,
  direction: "outgoing" | "incoming" = "outgoing",
) {
  vi.spyOn(history, "details").mockImplementation(async (_repo, oid) => ({
    message: oid,
    files: [
      {
        id: oid,
        path: "shared.txt",
        oldPath: null,
        status: oid === "A" ? "A" : oid === "C" ? "D" : "M",
      },
    ],
  }));
  return render(
    <Outgoing
      root={root}
      direction={direction}
      projectId="project"
      commits={values}
      truncated={false}
    />,
  );
}
it("uses selected outgoing revisions for the viewer and retains ambiguous paths by commit", async () => {
  setup();
  fireEvent.doubleClick(await screen.findByText("shared.txt"));
  expect(openCommitDiff).toHaveBeenCalledWith("project", [
    expect.objectContaining({ oid: "C", parent: "B", repoId: "repo" }),
  ]);
  fireEvent.click(
    screen.getByText("Commit A", { selector: ".outgoing-row span" }),
    { ctrlKey: true },
  );
  await screen.findByRole("button", { name: "A · Commit A" });
  expect(screen.queryByRole("button", { name: "B · Commit B" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "View diff" }));
  expect(openCommitDiff).toHaveBeenLastCalledWith(
    "project",
    expect.arrayContaining([
      expect.objectContaining({ oid: "A" }),
      expect.objectContaining({ oid: "C" }),
    ]),
  );
  fireEvent.click(
    screen.getByText("Commit C", { selector: ".outgoing-row span" }),
    { shiftKey: true },
  );
  await screen.findByRole("button", { name: "B · Commit B" });
});
it("loads the chosen merge parent and discards a late details response", async () => {
  const merge = { ...commits[0], parents: ["B", "A"] };
  let finish!: (value: Details) => void;
  vi.spyOn(history, "details")
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValue({
      message: "",
      files: [
        { id: "current", path: "current.txt", oldPath: null, status: "M" },
      ],
    });
  render(
    <Outgoing
      root={root}
      projectId="project"
      commits={[merge]}
      truncated={false}
    />,
  );
  await waitFor(() =>
    expect(history.details).toHaveBeenCalledWith("repo", "C", "B"),
  );
  fireEvent.change(screen.getByLabelText("Parent of C"), {
    target: { value: "A" },
  });
  await screen.findByText("current.txt");
  await act(async () =>
    finish({
      message: "",
      files: [{ id: "old", path: "old.txt", oldPath: null, status: "A" }],
    }),
  );
  expect(screen.queryByText("old.txt")).toBeNull();
  fireEvent.doubleClick(screen.getByText("current.txt"));
  expect(openCommitDiff).toHaveBeenCalledWith("project", [
    expect.objectContaining({ parent: "A" }),
  ]);
});
it("does not reuse file contexts after the repository changes", async () => {
  const view = setup();
  await screen.findByText("shared.txt");
  vi.mocked(history.details).mockImplementation(() => new Promise(() => {}));
  view.rerender(
    <Outgoing
      root={{ ...root, repoId: "other" }}
      projectId="project"
      commits={commits}
      truncated={false}
    />,
  );
  expect(screen.queryByText("shared.txt")).toBeNull();
  expect(screen.getByText("Loading changes…")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "View diff" })).toBeNull();
});
it("shows read failure without retaining a stale tree", async () => {
  setup();
  await screen.findByText("shared.txt");
  vi.mocked(history.details).mockRejectedValue(
    new Error("Revision unavailable"),
  );
  fireEvent.click(
    screen.getByText("Commit A", { selector: ".outgoing-row span" }),
  );
  await screen.findByRole("alert");
  fireEvent.click(screen.getByLabelText("Dismiss error"));
  expect(screen.queryByText("Loading changes…")).toBeNull();
  vi.mocked(history.details).mockResolvedValue({ message: "", files: [] });
  fireEvent.click(screen.getByText("Retry loading changes"));
  await waitFor(() =>
    expect(screen.queryByText("Loading changes…")).toBeNull(),
  );
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByText("shared.txt")).toBeNull();
  expect(screen.queryByText("View diff")).toBeNull();
});
it("shows empty and bounded outgoing states explicitly", async () => {
  const view = setup([]);
  await screen.findByText("No outgoing commits.");
  view.rerender(
    <Outgoing root={root} projectId="project" commits={commits} truncated />,
  );
  expect(screen.getByText(/Only the first 200/)).toBeTruthy();
  await screen.findByText("shared.txt");
});

it("keeps controls supplied by the layout mounted across preview changes", async () => {
  vi.spyOn(history, "details").mockResolvedValue({ message: "", files: [] });
  const layout = (graph: React.ReactNode, tree: React.ReactNode) => (
    <div>
      <input aria-label="Upstream" defaultValue="main" />
      {graph}
      {tree}
    </div>
  );
  const view = render(
    <Outgoing
      root={root}
      projectId="project"
      commits={[]}
      truncated={false}
      placeholder="Review the destination to load commits."
      render={layout}
    />,
  );
  const field = screen.getByLabelText("Upstream");
  field.focus();
  fireEvent.change(field, { target: { value: "release" } });
  view.rerender(
    <Outgoing
      root={root}
      projectId="project"
      commits={commits}
      truncated={false}
      render={layout}
    />,
  );
  await waitFor(() => expect(history.details).toHaveBeenCalled());
  expect(screen.getByLabelText("Upstream")).toBe(field);
  expect(document.activeElement).toBe(field);
  expect((field as HTMLInputElement).value).toBe("release");
});

it("moves keyboard focus with the commit selection and extends ranges", async () => {
  setup();
  await screen.findByText("shared.txt");
  const rows = [
    ...document.querySelectorAll<HTMLButtonElement>(".outgoing-row"),
  ];
  rows[0].focus();
  fireEvent.keyDown(rows[0], { key: "ArrowDown" });
  expect(document.activeElement).toBe(rows[1]);
  expect(rows[1].getAttribute("aria-pressed")).toBe("true");
  fireEvent.keyDown(rows[1], { key: "ArrowDown", shiftKey: true });
  expect(document.activeElement).toBe(rows[2]);
  expect(rows[1].getAttribute("aria-pressed")).toBe("true");
  expect(rows[2].getAttribute("aria-pressed")).toBe("true");
  await screen.findByRole("button", { name: "B · Commit B" });
});

it.each(["outgoing", "incoming"] as const)(
  "joins only consecutive selected %s commits and restores separated ends",
  async (direction) => {
    setup(commits, direction);
    await screen.findByText("shared.txt");
    const rows = [
      ...document.querySelectorAll<HTMLButtonElement>(".outgoing-row"),
    ];
    const neighbors = () =>
      rows.map((row) => [
        row.getAttribute("aria-pressed"),
        row.getAttribute("data-selected-before"),
        row.getAttribute("data-selected-after"),
      ]);
    expect(neighbors()[0]).toEqual(["true", "false", "false"]);
    fireEvent.click(rows[1], { ctrlKey: true });
    expect(neighbors().slice(0, 2)).toEqual([
      ["true", "false", "true"],
      ["true", "true", "false"],
    ]);
    fireEvent.click(rows[2], { ctrlKey: true });
    expect(neighbors()).toEqual([
      ["true", "false", "true"],
      ["true", "true", "true"],
      ["true", "true", "false"],
    ]);
    fireEvent.click(rows[1], { ctrlKey: true });
    expect(neighbors()[0]).toEqual(["true", "false", "false"]);
    expect(neighbors()[2]).toEqual(["true", "false", "false"]);
    await screen.findByRole("button", { name: "A · Commit A" });
  },
);

it("keeps selected runs joined across both ends of a virtual commit window", async () => {
  const many = Array.from({ length: 80 }, (_, index) => ({
    ...commits[0],
    oid: `commit-${index}`,
    subject: `Commit ${index}`,
    parents: index < 79 ? [`commit-${index + 1}`] : [],
  }));
  setup(many);
  await screen.findByText("shared.txt");
  const list = document.querySelector<HTMLDivElement>(".outgoing-list")!;
  fireEvent.scroll(list, { target: { scrollTop: 75 * 34 } });
  const last = screen.getByText("Commit 79", {
    selector: ".outgoing-row span",
  });
  fireEvent.click(last, { shiftKey: true });
  fireEvent.scroll(list, { target: { scrollTop: 15 * 34 } });
  const rows = [
    ...document.querySelectorAll<HTMLButtonElement>(".outgoing-row"),
  ];
  expect(rows[0].textContent).toContain("Commit 10");
  expect(rows.at(-1)?.textContent).toContain("Commit 49");
  for (const row of [rows[0], rows.at(-1)!]) {
    expect(row.getAttribute("aria-pressed")).toBe("true");
    expect(row.getAttribute("data-selected-before")).toBe("true");
    expect(row.getAttribute("data-selected-after")).toBe("true");
  }
  await waitFor(() =>
    expect(history.details).toHaveBeenCalledWith("repo", "commit-79", null),
  );
});

it("labels incoming commits and skips reads for a placeholder", async () => {
  const read = vi
    .spyOn(history, "details")
    .mockResolvedValue({ message: "", files: [] });
  const view = render(
    <Outgoing
      root={root}
      projectId="project"
      commits={[]}
      truncated={false}
      direction="incoming"
      placeholder="Fetch to review incoming changes."
    />,
  );
  expect(screen.getByRole("region", { name: "Incoming commits" })).toBeTruthy();
  expect(screen.getByText("Fetch to review incoming changes.")).toBeTruthy();
  expect(
    screen.getByText("Select a commit to see its changed files."),
  ).toBeTruthy();
  expect(read).not.toHaveBeenCalled();
  view.rerender(
    <Outgoing
      root={root}
      projectId="project"
      commits={commits}
      truncated={false}
      direction="incoming"
    />,
  );
  await waitFor(() => expect(read).toHaveBeenCalledWith("repo", "C", "B"));
  expect(screen.getByRole("region", { name: "Incoming files" })).toBeTruthy();
});

it.each(["outgoing", "incoming"] as const)(
  "opens the single selected %s commit and a selected range with View diff",
  async (direction) => {
    setup(commits, direction);
    expect(screen.queryByRole("button", { name: "View diff" })).toBeNull();
    await screen.findByText("shared.txt");
    const single = screen.getByRole("button", {
      name: "View diff",
    }) as HTMLButtonElement;
    expect(single.disabled).toBe(false);
    fireEvent.click(single);
    expect(openCommitDiff).toHaveBeenLastCalledWith("project", [
      expect.objectContaining({
        oid: "C",
        parent: "B",
        repoId: "repo",
        path: "shared.txt",
      }),
    ]);
    fireEvent.click(
      screen.getByText("Commit B", { selector: ".outgoing-row span" }),
      { shiftKey: true },
    );
    expect(screen.queryByRole("button", { name: "View diff" })).toBeNull();
    await screen.findByRole("button", { name: "B · Commit B" });
    const range = screen.getByRole("button", {
      name: "View diff",
    }) as HTMLButtonElement;
    expect(range.disabled).toBe(false);
    fireEvent.click(range);
    expect(openCommitDiff).toHaveBeenLastCalledWith("project", [
      expect.objectContaining({
        oid: "C",
        parent: "B",
        repoId: "repo",
        path: "shared.txt",
      }),
      expect.objectContaining({
        oid: "B",
        parent: "A",
        repoId: "repo",
        path: "shared.txt",
      }),
    ]);
    expect(openCommitDiff).toHaveBeenCalledTimes(2);
  },
);
