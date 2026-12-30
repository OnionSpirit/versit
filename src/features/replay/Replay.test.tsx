import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Integration, IntegrationDialog } from "./Integration";
import { merge } from "../../ipc/merge";
import { CommitActions } from "./CommitActions";
import { Plan, planProblem } from "./Plan";
import { history, type Branch } from "../../ipc/history";
import {
  replay,
  type ReplayPreview,
  type ReplayRequest,
  type ReplayStep,
} from "../../ipc/replay";
import type { Snapshot } from "../../ipc/repository";
import type { Revision } from "../log/CommitChanges";

vi.mock("../sync/operations", () => ({
  useOperation: () => undefined,
  dismissOperation: vi.fn(),
  runOperation: async (
    _root: Snapshot,
    _kind: string,
    task: () => Promise<unknown>,
    refresh: () => Promise<void>,
  ) => {
    await task();
    await refresh();
    return true;
  },
}));

const root: Snapshot = {
  repoId: "repo",
  generation: "1",
  head: "a".repeat(40),
  branch: "topic",
  path: "/tmp/repo",
  files: [],
};
const branches: Branch[] = [
  {
    name: "topic",
    refName: "refs/heads/topic",
    oid: "a".repeat(40),
    kind: "local",
    current: true,
  },
  {
    name: "main",
    refName: "refs/heads/main",
    oid: "b".repeat(40),
    kind: "local",
    current: false,
  },
  {
    name: "busy",
    refName: "refs/heads/busy",
    oid: "c".repeat(40),
    kind: "local",
    current: false,
    worktree: "/tmp/other",
  },
  {
    name: "origin/main",
    refName: "refs/remotes/origin/main",
    oid: "d".repeat(40),
    kind: "remote",
    current: false,
  },
];
const commits = ["A", "B", "C"].map((letter) => ({
  oid: letter.repeat(40),
  subject: letter,
  author: "Author",
  message: letter + " message",
}));
function preview(request: ReplayRequest): ReplayPreview {
  return {
    request,
    token: "preview-token",
    head: root.head!,
    currentBranch: root.branch!,
    branchOid: "a".repeat(40),
    targetOid: "b".repeat(40),
    commits,
    paths: ["src/main.rs"],
  };
}
function revisions(): Revision[] {
  return [...commits].reverse().map((commit) => ({
    repoId: root.repoId,
    repository: root.path,
    parent: "parent",
    commit: {
      ...commit,
      parents: ["parent"],
      email: "test@example.invalid",
      timestamp: 1,
      refs: [],
    },
  }));
}
beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  });
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    },
  });
  vi.spyOn(history, "branches").mockResolvedValue(branches);
  vi.spyOn(replay, "preview").mockImplementation(async (_root, request) =>
    preview(request),
  );
  vi.spyOn(replay, "change").mockResolvedValue();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
async function rebase(interactive = false) {
  const refresh = vi.fn().mockResolvedValue(undefined);
  const view = render(
    <Integration root={root} kind="rebase" refresh={refresh} />,
  );
  const source = await screen.findByRole("region", {
    name: "Branch to rebase",
  });
  const onto = screen.getByRole("region", { name: "Rebase onto" });
  await within(source).findByRole("button", { name: "topic" });
  fireEvent.click(within(onto).getByRole("button", { name: "main" }));
  if (interactive)
    fireEvent.click(screen.getByRole("button", { name: "Interactive" }));
  return { source, onto, refresh, ...view };
}
it("uses local-only source branches and permits a remote target without mutating Git", async () => {
  const { source, onto } = await rebase();
  expect(within(source).queryByRole("button", { name: "Remote" })).toBeNull();
  expect(
    within(source)
      .getByRole("button", { name: "busy" })
      .hasAttribute("disabled"),
  ).toBe(true);
  fireEvent.click(within(onto).getByRole("button", { name: "Remote" }));
  fireEvent.click(within(onto).getByRole("button", { name: "origin/main" }));
  expect(replay.change).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Preview rebase" }));
  await screen.findByRole("button", { name: "Start rebase" });
  expect(replay.preview).toHaveBeenCalledWith(root, {
    kind: "rebase",
    branch: "refs/heads/topic",
    onto: "refs/remotes/origin/main",
    interactive: false,
  });
  expect(replay.change).not.toHaveBeenCalled();
});
it("submits the reviewed interactive order and edited message only after Start", async () => {
  const { refresh } = await rebase(true);
  fireEvent.click(screen.getByRole("button", { name: "Edit sequence" }));
  await screen.findByRole("combobox", { name: "Action for A" });
  fireEvent.click(screen.getByRole("button", { name: "Move up B" }));
  fireEvent.change(screen.getByRole("combobox", { name: "Action for B" }), {
    target: { value: "reword" },
  });
  fireEvent.change(screen.getByRole("textbox", { name: "Message for B" }), {
    target: { value: "New message" },
  });
  fireEvent.change(screen.getByRole("combobox", { name: "Action for C" }), {
    target: { value: "drop" },
  });
  expect(replay.change).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Start rebase" }));
  await waitFor(() =>
    expect(replay.change).toHaveBeenCalledWith(root, {
      kind: "start",
      token: "preview-token",
      request: {
        kind: "rebase",
        branch: "refs/heads/topic",
        onto: "refs/heads/main",
        interactive: true,
      },
      steps: [
        { oid: commits[1].oid, action: "reword", message: "New message" },
        { oid: commits[0].oid, action: "pick" },
        { oid: commits[2].oid, action: "drop", message: undefined },
      ],
    }),
  );
  expect(refresh).toHaveBeenCalledOnce();
});
it("requires a message and a preceding retained commit before interactive Start", async () => {
  await rebase(true);
  fireEvent.click(screen.getByRole("button", { name: "Edit sequence" }));
  await screen.findByRole("combobox", { name: "Action for A" });
  fireEvent.change(screen.getByRole("combobox", { name: "Action for A" }), {
    target: { value: "fixup" },
  });
  expect(
    screen.getByText(
      "The first retained commit cannot be squashed or fixed up.",
    ),
  ).toBeTruthy();
  expect(
    screen
      .getByRole("button", { name: "Start rebase" })
      .hasAttribute("disabled"),
  ).toBe(true);
  fireEvent.change(screen.getByRole("combobox", { name: "Action for A" }), {
    target: { value: "reword" },
  });
  fireEvent.change(screen.getByRole("textbox", { name: "Message for A" }), {
    target: { value: " " },
  });
  expect(
    screen.getByText("Enter a commit message for each Reword or Squash."),
  ).toBeTruthy();
  expect(replay.change).not.toHaveBeenCalled();
});
it("invalidates an interactive preview after repository generation changes", async () => {
  const { rerender, refresh } = await rebase(true);
  fireEvent.click(screen.getByRole("button", { name: "Edit sequence" }));
  await screen.findByRole("button", { name: "Start rebase" });
  rerender(
    <Integration
      root={{ ...root, generation: "2" }}
      kind="rebase"
      refresh={refresh}
    />,
  );
  expect(screen.queryByRole("button", { name: "Start rebase" })).toBeNull();
  expect(screen.queryByRole("list", { name: "Rebase sequence" })).toBeNull();
  expect(replay.change).not.toHaveBeenCalled();
});
it("blocks a dirty working copy and shows failed preview diagnostics", async () => {
  const view = render(
    <Integration
      root={{
        ...root,
        files: [{ id: "f", path: "file", oldPath: null, xy: ".M" }],
      }}
      kind="rebase"
      initialTarget="refs/heads/main"
      refresh={async () => {}}
    />,
  );
  await screen.findAllByRole("button", { name: "topic" });
  expect(
    screen
      .getByRole("button", { name: "Preview rebase" })
      .hasAttribute("disabled"),
  ).toBe(true);
  expect(
    screen.getByText("Commit or stash your changes before continuing."),
  ).toBeTruthy();
  view.unmount();
  vi.mocked(replay.preview).mockRejectedValue(
    new Error("Preview changed externally"),
  );
  await rebase();
  fireEvent.click(screen.getByRole("button", { name: "Preview rebase" }));
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Preview changed externally",
  );
  expect(replay.change).not.toHaveBeenCalled();
});
it("cancels the reviewed sequence without starting Git", async () => {
  await rebase(true);
  fireEvent.click(screen.getByRole("button", { name: "Edit sequence" }));
  await screen.findByRole("button", { name: "Start rebase" });
  fireEvent.keyDown(screen.getByRole("region", { name: "Rebase" }), {
    key: "Escape",
  });
  expect(screen.queryByRole("button", { name: "Start rebase" })).toBeNull();
  expect(screen.getByRole("button", { name: "Edit sequence" })).toBeTruthy();
  expect(replay.change).not.toHaveBeenCalled();
});
it("keeps the original squash group message across an intervening fixup", () => {
  function Fixture() {
    const [steps, setSteps] = useState<ReplayStep[]>(
      commits.map((c) => ({ oid: c.oid, action: "pick" })),
    );
    return (
      <Plan
        preview={preview({
          kind: "rebase",
          branch: "refs/heads/topic",
          onto: "refs/heads/main",
          interactive: true,
        })}
        steps={steps}
        change={setSteps}
        disabled={false}
      />
    );
  }
  render(<Fixture />);
  fireEvent.change(screen.getByRole("combobox", { name: "Action for B" }), {
    target: { value: "fixup" },
  });
  fireEvent.change(screen.getByRole("combobox", { name: "Action for C" }), {
    target: { value: "squash" },
  });
  expect(
    (
      screen.getByRole("textbox", {
        name: "Message for C",
      }) as HTMLTextAreaElement
    ).value,
  ).toBe("A message\n\nC message");
});
it("previews cherry-picked commits oldest first and uses the selected local destination", async () => {
  const refresh = vi.fn().mockResolvedValue(undefined);
  render(
    <CommitActions root={root} revisions={revisions()} refresh={refresh} />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Cherry Pick" }));
  const dialog = await screen.findByRole("dialog", { name: "Cherry Pick" });
  await within(dialog).findByRole("button", { name: "main" });
  await waitFor(() => expect(replay.preview).toHaveBeenCalled());
  expect(replay.change).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole("button", { name: "main" }));
  await waitFor(() =>
    expect(replay.preview).toHaveBeenLastCalledWith(root, {
      kind: "cherryPick",
      branch: "refs/heads/main",
      commits: commits.map((c) => c.oid),
      mainline: undefined,
    }),
  );
  await waitFor(() =>
    expect(
      within(dialog)
        .getByRole("button", { name: "Apply" })
        .hasAttribute("disabled"),
    ).toBe(false),
  );
  expect(dialog.textContent).toContain("Switch to main and apply");
  fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
  await waitFor(() =>
    expect(replay.change).toHaveBeenCalledWith(root, {
      kind: "start",
      token: "preview-token",
      request: {
        kind: "cherryPick",
        branch: "refs/heads/main",
        commits: commits.map((c) => c.oid),
        mainline: undefined,
      },
    }),
  );
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(refresh).toHaveBeenCalledOnce();
});
it("blocks cherry-pick across repositories and a mixed selection containing a merge", () => {
  const selected = revisions();
  const view = render(
    <CommitActions
      root={root}
      revisions={[selected[0], { ...selected[1], repoId: "other" }]}
      refresh={async () => {}}
    />,
  );
  expect(
    screen
      .getByRole("button", { name: "Cherry Pick" })
      .hasAttribute("disabled"),
  ).toBe(true);
  expect(
    screen
      .getByRole("button", { name: "Cherry Pick" })
      .getAttribute("aria-description"),
  ).toContain("one repository");
  view.rerender(
    <CommitActions
      root={root}
      revisions={[
        {
          ...selected[0],
          commit: { ...selected[0].commit, parents: ["p1", "p2"] },
        },
        selected[1],
      ]}
      refresh={async () => {}}
    />,
  );
  expect(
    screen
      .getByRole("button", { name: "Cherry Pick" })
      .getAttribute("aria-description"),
  ).toBe("Pick a merge commit separately.");
  expect(replay.preview).not.toHaveBeenCalled();
});
it("requires a new cherry-pick preview when a merge mainline changes", async () => {
  const selected = revisions()[0];
  render(
    <CommitActions
      root={root}
      revisions={[
        {
          ...selected,
          parent: "p2",
          commit: { ...selected.commit, parents: ["p1", "p2"] },
        },
      ]}
      refresh={async () => {}}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Cherry Pick" }));
  const mainline = await screen.findByRole("combobox", {
    name: "Mainline parent",
  });
  await waitFor(() =>
    expect(replay.preview).toHaveBeenCalledWith(
      root,
      expect.objectContaining({ mainline: 2 }),
    ),
  );
  fireEvent.change(mainline, { target: { value: "1" } });
  await waitFor(() =>
    expect(replay.preview).toHaveBeenLastCalledWith(
      root,
      expect.objectContaining({ mainline: 1 }),
    ),
  );
  expect(replay.change).not.toHaveBeenCalled();
});
it("shows cherry-pick preview failure and allows cancellation with no mutation", async () => {
  vi.mocked(replay.preview).mockRejectedValue(new Error("Dirty working tree"));
  render(
    <CommitActions
      root={root}
      revisions={revisions()}
      refresh={async () => {}}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Cherry Pick" }));
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Dirty working tree",
  );
  const dialog = screen.getByRole("dialog");
  expect(
    within(dialog)
      .getByRole("button", { name: "Apply" })
      .hasAttribute("disabled"),
  ).toBe(true);
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(replay.change).not.toHaveBeenCalled();
});
it("rejects all dropped sequences and accepts ordinary picks", () => {
  expect(
    planProblem(commits.map((c) => ({ oid: c.oid, action: "drop" }))),
  ).toBe("Keep at least one commit.");
  expect(
    planProblem(commits.map((c) => ({ oid: c.oid, action: "pick" }))),
  ).toBe("");
});

it("ignores a late cherry-pick preview for the previous target", async () => {
  let finishOld!: (value: ReplayPreview) => void;
  let finishNew!: (value: ReplayPreview) => void;
  const requests: ReplayRequest[] = [];
  vi.mocked(replay.preview).mockImplementation((_root, request) => {
    requests.push(request);
    return new Promise<ReplayPreview>((resolve) => {
      if (request.branch === "refs/heads/topic") finishOld = resolve;
      else finishNew = resolve;
    });
  });
  render(
    <CommitActions
      root={root}
      revisions={revisions()}
      refresh={async () => {}}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Cherry Pick" }));
  const dialog = await screen.findByRole("dialog", { name: "Cherry Pick" });
  await within(dialog).findByRole("button", { name: "main" });
  await waitFor(() => expect(requests).toHaveLength(1));
  fireEvent.click(within(dialog).getByRole("button", { name: "main" }));
  await waitFor(() => expect(requests).toHaveLength(2));
  await act(async () => finishOld(preview(requests[0])));
  expect(
    within(dialog)
      .getByRole("button", { name: "Apply" })
      .hasAttribute("disabled"),
  ).toBe(true);
  expect(replay.change).not.toHaveBeenCalled();
  await act(async () => finishNew(preview(requests[1])));
  expect(
    within(dialog)
      .getByRole("button", { name: "Apply" })
      .hasAttribute("disabled"),
  ).toBe(false);
  fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
  await waitFor(() =>
    expect(replay.change).toHaveBeenCalledWith(
      root,
      expect.objectContaining({ request: requests[1] }),
    ),
  );
});

it.each(["rebase", "merge"] as const)(
  "confirms quick %s with both branches without opening the workspace",
  async (kind) => {
    const close = vi.fn();
    const refresh = vi.fn().mockResolvedValue(undefined);
    const target = "refs/heads/main";
    vi.spyOn(merge, "preview").mockResolvedValue({
      token: "merge-token",
      head: root.head!,
      oid: branches[1].oid,
      source: target,
      mode: "fastForward",
      paths: ["src/a"],
    });
    vi.spyOn(merge, "change").mockResolvedValue();
    const open = () =>
      render(
        <IntegrationDialog
          kind={kind}
          initialTarget={target}
          root={root}
          refresh={refresh}
          close={close}
        />,
      );
    const view = open();
    const apply = await screen.findByRole("button", { name: "Apply" });
    await waitFor(() => expect(apply.hasAttribute("disabled")).toBe(false));
    const dialog = screen.getByRole("dialog");
    expect(
      dialog.querySelector(".integration-branches,.interactive-toggle"),
    ).toBeNull();
    expect(dialog.querySelector(".quick-direction")?.textContent).toBe(
      kind === "rebase" ? "Rebase topic onto main?" : "Merge main into topic?",
    );
    expect(merge.change).not.toHaveBeenCalled();
    expect(replay.change).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(close).toHaveBeenCalledTimes(1);
    view.unmount();
    open();
    const submit = await screen.findByRole("button", { name: "Apply" });
    await waitFor(() => expect(submit.hasAttribute("disabled")).toBe(false));
    fireEvent.click(submit);
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    if (kind === "merge")
      expect(merge.change).toHaveBeenCalledWith(root, {
        kind: "start",
        source: target,
        token: "merge-token",
      });
    else
      expect(replay.change).toHaveBeenCalledWith(root, {
        kind: "start",
        request: {
          kind: "rebase",
          branch: "refs/heads/topic",
          onto: target,
          interactive: false,
        },
        token: "preview-token",
      });
  },
);

it("previews a multi-commit drop on the current branch and requires explicit confirmation", async () => {
  const refresh = vi.fn().mockResolvedValue(undefined);
  vi.mocked(replay.preview).mockImplementation(async (_root, request) => ({
    ...preview(request),
    autostash: true,
  }));
  render(
    <CommitActions root={root} revisions={revisions()} refresh={refresh} />,
  );
  expect(
    screen.queryByRole("button", { name: "Revert Branch Here" }),
  ).toBeNull();
  expect(screen.queryByRole("button", { name: "Edit Message" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Drop" }));
  const dialog = within(screen.getByRole("dialog", { name: "Drop" }));
  await dialog.findByText(/stash/i);
  const request = {
    kind: "drop",
    branch: "refs/heads/topic",
    commits: commits.map((c) => c.oid),
  };
  expect(replay.preview).toHaveBeenCalledWith(root, request);
  expect(replay.change).not.toHaveBeenCalled();
  expect(dialog.queryByRole("region", { name: "Target branch" })).toBeNull();
  fireEvent.click(dialog.getByRole("button", { name: "Drop" }));
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  expect(replay.change).toHaveBeenCalledWith(root, {
    kind: "start",
    token: "preview-token",
    request,
  });
});

it("reverts exactly one commit on the checked-out branch, respecting the chosen mainline", async () => {
  const [revision] = revisions();
  revision.commit.parents = ["parent-1", "parent-2"];
  revision.parent = "parent-2";
  render(
    <CommitActions root={root} revisions={[revision]} refresh={vi.fn()} />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Revert Branch Here" }));
  const dialog = within(
    screen.getByRole("dialog", { name: "Revert Branch Here" }),
  );
  const confirm = dialog.getByRole("button", { name: "Revert Branch Here" });
  await waitFor(() => expect(confirm.hasAttribute("disabled")).toBe(false));
  expect(replay.preview).toHaveBeenCalledWith(
    root,
    expect.objectContaining({ kind: "revert", mainline: 2 }),
  );
  fireEvent.change(dialog.getByLabelText("Mainline parent"), {
    target: { value: "1" },
  });
  await waitFor(() => expect(confirm.hasAttribute("disabled")).toBe(false));
  fireEvent.click(confirm);
  await waitFor(() =>
    expect(replay.change).toHaveBeenCalledWith(root, {
      kind: "start",
      token: "preview-token",
      request: {
        kind: "revert",
        branch: "refs/heads/topic",
        commit: revision.commit.oid,
        mainline: 1,
      },
    }),
  );
});

it("disables Drop for a mixed repository selection and blocks a rejected preview", async () => {
  const selected = revisions();
  const { rerender } = render(
    <CommitActions
      root={root}
      revisions={[selected[0], { ...selected[1], repoId: "other" }]}
      refresh={vi.fn()}
    />,
  );
  expect(
    screen.getByRole("button", { name: "Drop" }).hasAttribute("disabled"),
  ).toBe(true);
  vi.mocked(replay.preview).mockRejectedValue(new Error("Not on this branch."));
  rerender(
    <CommitActions root={root} revisions={selected} refresh={vi.fn()} />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Drop" }));
  const dialog = within(screen.getByRole("dialog", { name: "Drop" }));
  await dialog.findByText("Not on this branch.");
  expect(
    dialog.getByRole("button", { name: "Drop" }).hasAttribute("disabled"),
  ).toBe(true);
  fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
  expect(replay.change).not.toHaveBeenCalled();
});

it("edits one commit message through a verified replay without changing descendant messages", async () => {
  const [revision] = revisions();
  const refresh = vi.fn().mockResolvedValue(undefined);
  render(
    <CommitActions root={root} revisions={[revision]} refresh={refresh} />,
  );
  for (const name of [
    "Cherry Pick",
    "Drop",
    "Revert Branch Here",
    "Edit Message",
  ])
    expect(
      screen.getByRole("button", { name }).querySelector("svg"),
    ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Edit Message" }));
  const dialog = within(screen.getByRole("dialog", { name: "Edit Message" }));
  const field = dialog.getByRole("textbox", { name: "Commit message" });
  await waitFor(() =>
    expect((field as HTMLTextAreaElement).value).toBe("C message"),
  );
  expect(replay.preview).toHaveBeenCalledWith(root, {
    kind: "reword",
    branch: "refs/heads/topic",
    commit: revision.commit.oid,
  });
  expect(replay.change).not.toHaveBeenCalled();
  fireEvent.change(field, { target: { value: "" } });
  expect(
    dialog
      .getByRole("button", { name: "Edit Message" })
      .hasAttribute("disabled"),
  ).toBe(true);
  fireEvent.change(field, {
    target: { value: "Corrected subject\n\nFull body" },
  });
  fireEvent.click(dialog.getByRole("button", { name: "Edit Message" }));
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  expect(replay.change).toHaveBeenCalledWith(root, {
    kind: "start",
    token: "preview-token",
    request: {
      kind: "reword",
      branch: "refs/heads/topic",
      commit: revision.commit.oid,
    },
    steps: commits.map((c) =>
      c.oid === revision.commit.oid
        ? {
            oid: c.oid,
            action: "reword",
            message: "Corrected subject\n\nFull body",
          }
        : { oid: c.oid, action: "pick" },
    ),
  });
});

it("blocks Edit Message while refreshing its preview and preserves the user's draft", async () => {
  const [revision] = revisions();
  const { rerender } = render(
    <CommitActions root={root} revisions={[revision]} refresh={vi.fn()} />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Edit Message" }));
  const dialog = within(screen.getByRole("dialog", { name: "Edit Message" }));
  const field = dialog.getByRole("textbox", { name: "Commit message" });
  await waitFor(() =>
    expect((field as HTMLTextAreaElement).value).toBe("C message"),
  );
  fireEvent.change(field, { target: { value: "My draft" } });
  let finish!: (value: ReplayPreview) => void;
  vi.mocked(replay.preview).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  rerender(
    <CommitActions
      root={{ ...root, generation: "2" }}
      revisions={[revision]}
      refresh={vi.fn()}
    />,
  );
  const submit = dialog.getByRole("button", { name: "Edit Message" });
  expect(submit.hasAttribute("disabled")).toBe(true);
  fireEvent.click(submit);
  expect(replay.change).not.toHaveBeenCalled();
  await act(async () =>
    finish(
      preview({
        kind: "reword",
        branch: "refs/heads/topic",
        commit: revision.commit.oid,
      }),
    ),
  );
  expect((field as HTMLTextAreaElement).value).toBe("My draft");
  expect(submit.hasAttribute("disabled")).toBe(false);
});
