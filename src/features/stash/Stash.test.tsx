import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { Stash, GlobalStash } from "./Stash";
import { stash } from "../../ipc/stash";
import { dismissOperation } from "../sync/operations";
vi.mock("../changes/DiffWindow", () => ({
  openCommitDiff: vi.fn().mockResolvedValue(undefined),
}));
import { openCommitDiff } from "../changes/DiffWindow";
const diff = [
  {
    layer: "unstaged" as const,
    oid: "a".repeat(40),
    parent: "b".repeat(40),
    files: [
      { id: "file-id", path: "src/saved.txt", oldPath: null, status: "M" },
    ],
  },
];
const entry = {
  index: 0,
  oid: "a".repeat(40),
  message: "saved work",
  canDrop: true,
  popToken: "verified-stash-stack",
};
const root = {
  repoId: "repo",
  generation: "1",
  head: "abc",
  branch: "main",
  path: "/tmp/repo",
  files: [],
};
beforeEach(() => {
  vi.spyOn(stash, "list").mockResolvedValue([entry]);
  vi.spyOn(stash, "diff").mockResolvedValue(diff);
});
afterEach(() => {
  cleanup();
  dismissOperation(root.repoId);
  vi.restoreAllMocks();
});
it("requires confirmation with the selected OID and allows cancellation", async () => {
  const change = vi
    .spyOn(stash, "change")
    .mockResolvedValue({ oid: entry.oid, conflicts: [] });
  render(<Stash projectId="project" root={root} refresh={async () => {}} />);
  await screen.findByText("saved.txt");
  fireEvent.click(screen.getByRole("button", { name: "Delete…" }));
  expect(screen.getByText(entry.oid)).toBeTruthy();
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Cancel"));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Delete…" }));
  fireEvent.click(screen.getByText("Confirm deletion"));
  await waitFor(() =>
    expect(change).toHaveBeenCalledWith(root, {
      kind: "drop",
      index: 0,
      oid: entry.oid,
      confirmed: true,
    }),
  );
});
it("confirms Pop with the selected OID and warns about saved staged changes", async () => {
  vi.mocked(stash.diff).mockResolvedValue([{ ...diff[0], layer: "staged" }]);
  const change = vi
    .spyOn(stash, "change")
    .mockResolvedValue({ oid: entry.oid, conflicts: [] });
  render(<Stash projectId="project" root={root} refresh={async () => {}} />);
  await screen.findByText("saved.txt");
  fireEvent.click(screen.getByRole("button", { name: "Pop…" }));
  const confirmation = screen.getByRole("alertdialog", { name: "Pop stash" });
  expect(confirmation.textContent).toContain(entry.oid);
  expect(confirmation.textContent).toContain(
    "saved index will not be restored",
  );
  expect(change).not.toHaveBeenCalled();
  fireEvent.keyDown(confirmation, { key: "Escape" });
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Pop…" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm Pop" }));
  await waitFor(() =>
    expect(change).toHaveBeenCalledWith(root, {
      kind: "pop",
      index: 0,
      oid: entry.oid,
      confirmed: true,
      token: entry.popToken,
    }),
  );
  expect((await screen.findByRole("status")).textContent).toContain(
    "was removed",
  );
});

it("keeps the entry and reports paths when Pop conflicts", async () => {
  vi.spyOn(stash, "change").mockResolvedValue({
    oid: entry.oid,
    conflicts: ["src/pop-conflict.rs"],
  });
  render(<Stash projectId="project" root={root} refresh={async () => {}} />);
  await screen.findByText("saved.txt");
  fireEvent.click(screen.getByRole("button", { name: "Pop…" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm Pop" }));
  await screen.findByText("src/pop-conflict.rs");
  expect(screen.getByRole("status").textContent).toContain("was kept");
  expect(await screen.findByText("saved work")).toBeTruthy();
});

const stack = [
  { ...entry, canDrop: false, message: "newest", popToken: "stack-0" },
  {
    ...entry,
    index: 1,
    canDrop: false,
    message: "middle",
    popToken: "stack-1",
  },
  {
    ...entry,
    index: 2,
    oid: "c".repeat(40),
    canDrop: false,
    message: "oldest",
    popToken: "stack-2",
  },
];

it("pops a selected middle entry and refreshes the surviving positions", async () => {
  vi.mocked(stash.list)
    .mockResolvedValueOnce(stack)
    .mockResolvedValue([
      { ...stack[0], popToken: "remaining-0" },
      { ...stack[2], index: 1, popToken: "remaining-1" },
    ]);
  const change = vi
    .spyOn(stash, "change")
    .mockResolvedValue({ oid: stack[1].oid, conflicts: [] });
  const refresh = vi.fn().mockResolvedValue(undefined);
  render(<Stash projectId="project" root={root} refresh={refresh} />);
  await screen.findByText("saved.txt");
  fireEvent.click(screen.getByRole("button", { name: /stash@\{1\}.*middle/ }));
  await waitFor(() =>
    expect(stash.diff).toHaveBeenLastCalledWith(root, stack[1]),
  );
  await screen.findByText("saved.txt");
  fireEvent.click(screen.getByRole("button", { name: "Pop…" }));
  expect(screen.getByRole("alertdialog").textContent).toContain("stash@{1}");
  fireEvent.click(screen.getByRole("button", { name: "Confirm Pop" }));
  await waitFor(() =>
    expect(change).toHaveBeenCalledWith(root, {
      kind: "pop",
      index: 1,
      oid: stack[1].oid,
      token: "stack-1",
      confirmed: true,
    }),
  );
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  await screen.findByRole("button", { name: /stash@\{1\}.*oldest/ });
  expect(screen.queryByRole("button", { name: /middle/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /stash@\{1\}.*oldest/ }));
  await screen.findByText("saved.txt");
  fireEvent.click(screen.getByRole("button", { name: "Pop…" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm Pop" }));
  await waitFor(() =>
    expect(change).toHaveBeenLastCalledWith(root, {
      kind: "pop",
      index: 1,
      oid: stack[2].oid,
      token: "remaining-1",
      confirmed: true,
    }),
  );
});

it("retains every entry when the selected middle Pop conflicts", async () => {
  vi.mocked(stash.list).mockResolvedValue(stack);
  vi.spyOn(stash, "change").mockResolvedValue({
    oid: stack[1].oid,
    conflicts: ["src/middle-conflict.rs"],
  });
  render(<Stash projectId="project" root={root} refresh={async () => {}} />);
  fireEvent.click(
    await screen.findByRole("button", { name: /stash@\{1\}.*middle/ }),
  );
  await screen.findByText("saved.txt");
  fireEvent.click(screen.getByRole("button", { name: "Pop…" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm Pop" }));
  await screen.findByText("src/middle-conflict.rs");
  expect(screen.getByRole("status").textContent).toContain("was kept");
  expect(
    await screen.findByRole("button", { name: /stash@\{1\}.*middle/ }),
  ).toBeTruthy();
  expect(screen.getAllByRole("button", { name: /stash@\{/ })).toHaveLength(3);
});

it("waits for the selected preview and ignores the previous duplicate OID response", async () => {
  let finish!: (value: typeof diff) => void;
  vi.mocked(stash.list).mockResolvedValue(stack);
  vi.mocked(stash.diff)
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValueOnce([
      { ...diff[0], files: [{ ...diff[0].files[0], path: "middle.txt" }] },
    ]);
  const change = vi
    .spyOn(stash, "change")
    .mockResolvedValue({ oid: stack[1].oid, conflicts: [] });
  render(<Stash projectId="project" root={root} refresh={async () => {}} />);
  await waitFor(() => expect(stash.diff).toHaveBeenCalledOnce());
  expect(
    (screen.getByRole("button", { name: "Pop…" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: /stash@\{1\}.*middle/ }));
  await screen.findByText("middle.txt");
  await act(async () => {
    finish(diff);
  });
  expect(screen.queryByText("saved.txt")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Pop…" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm Pop" }));
  await waitFor(() =>
    expect(change).toHaveBeenCalledWith(
      root,
      expect.objectContaining({ index: 1, token: "stack-1" }),
    ),
  );
});

it("reloads Pop tokens after a snapshot change and requires fresh confirmation", async () => {
  vi.mocked(stash.list)
    .mockResolvedValueOnce(stack)
    .mockResolvedValue([
      { ...stack[0], popToken: "fresh-stack-0" },
      { ...stack[1], popToken: "fresh-stack-1" },
      { ...stack[2], popToken: "fresh-stack-2" },
    ]);
  const change = vi
    .spyOn(stash, "change")
    .mockResolvedValue({ oid: stack[1].oid, conflicts: [] });
  const view = render(
    <Stash projectId="project" root={root} refresh={async () => {}} />,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: /stash@\{1\}.*middle/ }),
  );
  await screen.findByText("saved.txt");
  fireEvent.click(screen.getByRole("button", { name: "Pop…" }));
  const newer = { ...root, generation: "2" };
  view.rerender(
    <Stash projectId="project" root={newer} refresh={async () => {}} />,
  );
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(
    await screen.findByRole("button", { name: /stash@\{1\}.*middle/ }),
  );
  await screen.findByText("saved.txt");
  fireEvent.click(screen.getByRole("button", { name: "Pop…" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm Pop" }));
  await waitFor(() =>
    expect(change).toHaveBeenCalledWith(
      newer,
      expect.objectContaining({ index: 1, token: "fresh-stack-1" }),
    ),
  );
});

it("keeps the stack after a stale Pop token is rejected and sends a fresh token on retry", async () => {
  vi.mocked(stash.list)
    .mockResolvedValueOnce(stack)
    .mockResolvedValue([
      { ...stack[0], popToken: "after-change-0" },
      { ...stack[1], popToken: "after-change-1" },
      { ...stack[2], popToken: "after-change-2" },
    ]);
  const change = vi
    .spyOn(stash, "change")
    .mockRejectedValueOnce({
      code: "staleStash",
      message: "The stash list changed. Refresh and retry.",
    })
    .mockResolvedValue({ oid: stack[1].oid, conflicts: [] });
  render(<Stash projectId="project" root={root} refresh={async () => {}} />);
  fireEvent.click(
    await screen.findByRole("button", { name: /stash@\{1\}.*middle/ }),
  );
  await screen.findByText("saved.txt");
  fireEvent.click(screen.getByRole("button", { name: "Pop…" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm Pop" }));
  await screen.findByText("The stash list changed. Refresh and retry.");
  expect(screen.queryByText(/was removed/)).toBeNull();
  fireEvent.click(
    await screen.findByRole("button", { name: /stash@\{1\}.*middle/ }),
  );
  await screen.findByText("saved.txt");
  fireEvent.click(screen.getByRole("button", { name: "Pop…" }));
  expect(change).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "Confirm Pop" }));
  await waitFor(() =>
    expect(change).toHaveBeenLastCalledWith(
      root,
      expect.objectContaining({ index: 1, token: "after-change-1" }),
    ),
  );
});

it("reports a failed Pop without retrying or claiming deletion", async () => {
  const change = vi.spyOn(stash, "change").mockRejectedValue({
    code: "stashPopIncomplete",
    message:
      "Changes were applied, but the stash entry could not be removed. The entry was kept.",
  });
  render(<Stash projectId="project" root={root} refresh={async () => {}} />);
  await screen.findByText("saved.txt");
  fireEvent.click(screen.getByRole("button", { name: "Pop…" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm Pop" }));
  await screen.findByText(/Changes were applied, but the stash entry/);
  await screen.findByText("saved work");
  expect(change).toHaveBeenCalledOnce();
  expect(screen.queryByText(/was removed/)).toBeNull();
});

it("dismisses a Pop confirmation when its snapshot changes", async () => {
  const change = vi.spyOn(stash, "change");
  const view = render(
    <Stash projectId="project" root={root} refresh={async () => {}} />,
  );
  await screen.findByText("saved.txt");
  fireEvent.click(screen.getByRole("button", { name: "Pop…" }));
  view.rerender(
    <Stash
      projectId="project"
      root={{ ...root, generation: "2" }}
      refresh={async () => {}}
    />,
  );
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(change).not.toHaveBeenCalled();
});
it("shows conflict paths and keeps the stash entry after apply", async () => {
  const change = vi
    .spyOn(stash, "change")
    .mockResolvedValue({ oid: entry.oid, conflicts: ["src/conflict.rs"] });
  render(<Stash projectId="project" root={root} refresh={async () => {}} />);
  await screen.findByText("saved.txt");
  fireEvent.click(screen.getByText("Apply and keep in stash"));
  await screen.findByText("src/conflict.rs");
  await waitFor(() => expect(stash.list).toHaveBeenCalledTimes(2));
  await screen.findByText("saved work");
  expect(screen.getByRole("status").textContent).toContain("was kept");
  fireEvent.click(screen.getByLabelText("Dismiss result"));
  expect(screen.getByText("src/conflict.rs")).toBeTruthy();
  expect(change).toHaveBeenCalledWith(root, {
    kind: "apply",
    index: 0,
    oid: entry.oid,
  });
});

it.each(["multiple entries", "unsupported storage"])(
  "keeps Delete and Pop availability independent for %s",
  async (scenario) => {
    const change = vi.spyOn(stash, "change");
    vi.mocked(stash.list).mockResolvedValue(
      scenario === "multiple entries"
        ? [
            { ...entry, canDrop: false },
            {
              ...entry,
              index: 1,
              oid: "b".repeat(40),
              message: "older",
              canDrop: false,
            },
          ]
        : [{ ...entry, canDrop: false, popToken: null }],
    );
    render(<Stash projectId="project" root={root} refresh={async () => {}} />);
    await screen.findByText("saved.txt");
    expect(
      (screen.getByRole("button", { name: "Delete…" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      (screen.getByRole("button", { name: "Pop…" }) as HTMLButtonElement)
        .disabled,
    ).toBe(scenario === "unsupported storage");
    expect(screen.queryByText(/Deletion is available only/)).toBeNull();
    expect(
      (screen.getByText("Apply and keep in stash") as HTMLButtonElement)
        .disabled,
    ).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Delete…" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(change).not.toHaveBeenCalled();
  },
);

it("scopes global stash reads and writes to the selected tracked repository", async () => {
  const second = { ...root, repoId: "nested", path: "/tmp/repo/nested" };
  const change = vi
    .spyOn(stash, "change")
    .mockResolvedValue({ oid: entry.oid, conflicts: [] });
  const { rerender } = render(
    <GlobalStash
      projectId="project"
      roots={[root, second]}
      refresh={async () => {}}
    />,
  );
  await screen.findByText("saved.txt");
  fireEvent.change(screen.getByLabelText("Stash repository"), {
    target: { value: second.repoId },
  });
  await waitFor(() => expect(stash.list).toHaveBeenLastCalledWith(second));
  await screen.findByText("saved.txt");
  fireEvent.click(screen.getByText("Apply and keep in stash"));
  await waitFor(() =>
    expect(change).toHaveBeenCalledWith(second, {
      kind: "apply",
      index: 0,
      oid: entry.oid,
    }),
  );
  rerender(
    <GlobalStash projectId="project" roots={[root]} refresh={async () => {}} />,
  );
  await waitFor(() => expect(stash.list).toHaveBeenLastCalledWith(root));
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("runs middle-entry Pop only on the selected common Stash repository", async () => {
  const second = {
    ...root,
    repoId: "pop-nested",
    path: "/tmp/repo/pop-nested",
  };
  const change = vi
    .spyOn(stash, "change")
    .mockResolvedValue({ oid: stack[1].oid, conflicts: [] });
  vi.mocked(stash.list).mockResolvedValue(stack);
  render(
    <GlobalStash
      projectId="project"
      roots={[root, second]}
      refresh={async () => {}}
    />,
  );
  await screen.findByText("saved.txt");
  fireEvent.change(screen.getByLabelText("Stash repository"), {
    target: { value: second.repoId },
  });
  fireEvent.click(
    await screen.findByRole("button", { name: /stash@\{1\}.*middle/ }),
  );
  await screen.findByText("saved.txt");
  fireEvent.click(screen.getByRole("button", { name: "Pop…" }));
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Confirm Pop" }));
  await waitFor(() =>
    expect(change).toHaveBeenCalledWith(second, {
      kind: "pop",
      index: 1,
      oid: stack[1].oid,
      confirmed: true,
      token: stack[1].popToken,
    }),
  );
});
it("prevents changing repository while a stash operation is running", async () => {
  let finish!: (result: { oid: string; conflicts: string[] }) => void;
  vi.spyOn(stash, "change").mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  render(
    <GlobalStash
      projectId="project"
      roots={[root, { ...root, repoId: "other" }]}
      refresh={async () => {}}
    />,
  );
  await screen.findByText("saved.txt");
  fireEvent.click(screen.getByText("Apply and keep in stash"));
  expect(
    (screen.getByLabelText("Stash repository") as HTMLSelectElement).disabled,
  ).toBe(true);
  finish({ oid: entry.oid, conflicts: [] });
  await waitFor(() =>
    expect(
      (screen.getByLabelText("Stash repository") as HTMLSelectElement).disabled,
    ).toBe(false),
  );
});

it("opens a single-file stash entry with View diff", async () => {
  render(<Stash projectId="project" root={root} refresh={async () => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: "View diff" }));
  expect(openCommitDiff).toHaveBeenLastCalledWith("project", [
    expect.objectContaining({
      repoId: root.repoId,
      oid: diff[0].oid,
      parent: diff[0].parent,
      id: "file-id",
    }),
  ]);
});
it("opens the selected stash file with immutable revisions", async () => {
  render(<Stash projectId="project" root={root} refresh={async () => {}} />);
  fireEvent.doubleClick(await screen.findByText("saved.txt"));
  expect(openCommitDiff).toHaveBeenCalledWith(
    "project",
    [
      expect.objectContaining({
        repoId: root.repoId,
        oid: diff[0].oid,
        parent: diff[0].parent,
        id: "file-id",
      }),
    ],
    expect.any(String),
  );
});
it("disables apply after a failed changes read", async () => {
  vi.mocked(stash.diff).mockRejectedValue(new Error("Read failed"));
  render(<Stash projectId="project" root={root} refresh={async () => {}} />);
  await screen.findByText("Read failed");
  fireEvent.click(screen.getByLabelText("Dismiss error"));
  expect(screen.getByText("Changes unavailable")).toBeTruthy();
  expect(
    (screen.getByText("Apply and keep in stash") as HTMLButtonElement).disabled,
  ).toBe(true);
  expect(screen.queryByText("saved.txt")).toBeNull();
});
it("ignores a stale stash response after switching repository", async () => {
  let finish!: (value: typeof diff) => void;
  vi.mocked(stash.diff)
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValueOnce([
      { ...diff[0], files: [{ ...diff[0].files[0], path: "current.txt" }] },
    ]);
  const second = { ...root, repoId: "second" };
  render(
    <GlobalStash
      projectId="project"
      roots={[root, second]}
      refresh={async () => {}}
    />,
  );
  await waitFor(() => expect(stash.diff).toHaveBeenCalledTimes(1));
  fireEvent.change(screen.getByLabelText("Stash repository"), {
    target: { value: second.repoId },
  });
  await screen.findByText("current.txt");
  finish(diff);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(screen.queryByText("saved.txt")).toBeNull();
});

it("keeps the result of a stash apply when the workspace unmounts", async () => {
  let finish!: (value: { oid: string; conflicts: string[] }) => void;
  vi.spyOn(stash, "change").mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const refresh = vi.fn().mockResolvedValue(undefined);
  const view = render(<Stash projectId="p" root={root} refresh={refresh} />);
  await screen.findByText("saved.txt");
  fireEvent.click(screen.getByText("Apply and keep in stash"));
  view.unmount();
  finish({ oid: entry.oid, conflicts: ["work.rs"] });
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  render(<Stash projectId="p" root={root} refresh={refresh} />);
  expect((await screen.findByRole("status")).textContent).toContain("was kept");
});

it("reloads a returning global workspace after a pending drop finishes", async () => {
  let finish!: (value: { oid: string; conflicts: string[] }) => void;
  vi.spyOn(stash, "change").mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const refresh = vi.fn().mockResolvedValue(undefined);
  const local = render(<Stash projectId="p" root={root} refresh={refresh} />);
  await screen.findByText("saved.txt");
  fireEvent.click(screen.getByRole("button", { name: "Delete…" }));
  fireEvent.click(screen.getByText("Confirm deletion"));
  local.unmount();
  render(<GlobalStash projectId="p" roots={[root]} refresh={refresh} />);
  vi.mocked(stash.list).mockResolvedValue([]);
  finish({ oid: entry.oid, conflicts: [] });
  expect(await screen.findByText("No stash entries")).toBeTruthy();
  expect(screen.queryByText("saved.txt")).toBeNull();
  expect(stash.change).toHaveBeenCalledOnce();
});
