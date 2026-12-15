import { forgetState, restoreState } from "../../tabs";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Log } from "./Log";
import { history } from "../../ipc/history";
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
  await screen.findByText("First commit", { selector: ".log-subject" });
  await screen.findByText("hello");
  fireEvent.click(screen.getByLabelText("История README"));
  expect(open).toHaveBeenCalledWith("repo", "README");
  fireEvent.change(screen.getByLabelText("Автор"), {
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
