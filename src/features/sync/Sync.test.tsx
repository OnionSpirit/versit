import { afterEach, beforeEach, it, expect, vi } from "vitest";
import { useLayoutEffect } from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  act,
  within,
} from "@testing-library/react";
import { Sync } from "./Sync";
import { sync, type PushPreview } from "../../ipc/sync";
import { history } from "../../ipc/history";
import { cancelTransfer } from "../../ipc/transfer";
import { dismissOperation, operationFor } from "./operations";
vi.mock("../../ipc/transfer", () => ({
  runTransfer: async (
    _id: string,
    _progress: unknown,
    task: () => Promise<unknown>,
  ) => task(),
  cancelTransfer: vi.fn().mockResolvedValue(undefined),
}));

const root = {
  repoId: "repo",
  generation: "1",
  head: "a".repeat(40),
  branch: "main",
  path: "/tmp/fixture",
  files: [],
};
const remote = {
  name: "origin",
  url: "/tmp/bare",
  pushUrl: "/tmp/bare",
  usable: true,
  token: "remote",
};
const preview: PushPreview = {
  remote: "origin",
  branch: "main",
  url: "/tmp/bare",
  head: root.head,
  previous: "b".repeat(40),
  commits: [
    {
      oid: root.head,
      subject: "Local work",
      author: "Test",
      email: "",
      timestamp: 1,
      parents: [],
      refs: [],
    },
  ],
  truncated: false,
  force: false,
  token: "preview",
  upToDate: false,
};
const props = {
  root,
  projectId: "project",
  mode: "push" as const,
  visible: true,
  close: vi.fn(),
  minimize: vi.fn(),
  refresh: vi.fn().mockResolvedValue(undefined),
};
beforeEach(() => {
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
  vi.clearAllMocks();
  vi.spyOn(sync, "list").mockResolvedValue([remote]);
  vi.spyOn(history, "branches").mockResolvedValue([
    {
      name: "main",
      refName: "refs/heads/main",
      oid: root.head,
      kind: "local",
      current: true,
      upstream: "refs/remotes/origin/main",
    },
  ]);
  vi.spyOn(history, "details").mockResolvedValue({
    message: "Local work",
    files: [],
  });
  vi.spyOn(sync, "preview").mockResolvedValue(preview);
  vi.spyOn(sync, "change").mockResolvedValue();
});
afterEach(() => {
  cleanup();
  dismissOperation(root.repoId);
  vi.restoreAllMocks();
});
async function ready() {
  await waitFor(() =>
    expect(
      (screen.getByRole("combobox", { name: "Remote" }) as HTMLSelectElement)
        .value,
    ).toBe("origin"),
  );
}
async function inspect() {
  await ready();
  fireEvent.click(screen.getByRole("button", { name: "Preview Push" }));
  await screen.findByRole("button", { name: "Push" });
}
it("sends an ordinary push only after preview without a force lease", async () => {
  render(<Sync {...props} />);
  await inspect();
  expect(sync.change).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Push" }));
  await waitFor(() =>
    expect(sync.change).toHaveBeenCalledWith(
      root,
      {
        kind: "push",
        remote: "origin",
        branch: "main",
        token: "preview",
        confirmed: true,
        force: false,
        lease: null,
      },
      expect.any(String),
    ),
  );
  await waitFor(() => expect(operationFor(root.repoId)?.running).toBe(false));
});
it("requires an explicit remote selection when upstream is missing", async () => {
  vi.mocked(history.branches).mockResolvedValue([]);
  render(<Sync {...props} />);
  await screen.findByRole("option", { name: "origin" });
  expect(
    (screen.getByRole("combobox", { name: "Remote" }) as HTMLSelectElement)
      .value,
  ).toBe("");
  expect(
    (screen.getByRole("button", { name: "Preview Push" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  fireEvent.change(screen.getByRole("combobox", { name: "Remote" }), {
    target: { value: "origin" },
  });
  await inspect();
  expect(sync.preview).toHaveBeenCalledWith(
    root,
    remote,
    "main",
    expect.any(String),
    false,
  );
});
it("requires a new preview and separate confirmation for Force Push", async () => {
  render(<Sync {...props} />);
  await inspect();
  fireEvent.click(screen.getByRole("checkbox", { name: "Force Push" }));
  expect(screen.queryByRole("button", { name: "Push" })).toBeNull();
  vi.mocked(sync.preview).mockResolvedValue({ ...preview, force: true });
  await inspect();
  fireEvent.click(screen.getByRole("button", { name: "Push" }));
  const confirmation = screen.getByRole("dialog", {
    name: "Confirm Force Push",
  });
  expect(confirmation.textContent).toContain(remote.name);
  expect(confirmation.textContent).toContain("fixture · main");
  expect(sync.change).not.toHaveBeenCalled();
  fireEvent.click(within(confirmation).getByRole("button", { name: "Cancel" }));
  expect(
    screen.queryByRole("dialog", { name: "Confirm Force Push" }),
  ).toBeNull();
  expect(sync.change).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Push" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm Force Push" }));
  await waitFor(() =>
    expect(sync.change).toHaveBeenCalledWith(
      root,
      expect.objectContaining({
        kind: "push",
        force: true,
        lease: preview.previous,
      }),
      expect.any(String),
    ),
  );
  await waitFor(() => expect(operationFor(root.repoId)?.running).toBe(false));
});
it("discards a late preview after the snapshot changes", async () => {
  let resolve!: (p: PushPreview) => void;
  vi.mocked(sync.preview).mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  const view = render(<Sync {...props} />);
  await ready();
  fireEvent.click(screen.getByRole("button", { name: "Preview Push" }));
  view.rerender(<Sync {...props} root={{ ...root, generation: "2" }} />);
  await act(async () => resolve(preview));
  expect(screen.queryByRole("button", { name: "Push" })).toBeNull();
});
it("keeps a running push alive when the tile closes", async () => {
  let resolve!: () => void;
  vi.mocked(sync.change).mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  const view = render(<Sync {...props} />);
  await inspect();
  fireEvent.click(screen.getByRole("button", { name: "Push" }));
  await waitFor(() => expect(operationFor(root.repoId)?.running).toBe(true));
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(props.close).toHaveBeenCalled();
  view.unmount();
  expect(cancelTransfer).not.toHaveBeenCalled();
  expect(operationFor(root.repoId)?.running).toBe(true);
  await act(async () => resolve());
  await waitFor(() => expect(operationFor(root.repoId)?.running).toBe(false));
});
it("reports unknown outcomes and invalidates the used preview", async () => {
  vi.mocked(sync.change).mockRejectedValue({
    code: "outcomeUnknown",
    message: "Check the remote branch",
  });
  render(<Sync {...props} />);
  await inspect();
  fireEvent.click(screen.getByRole("button", { name: "Push" }));
  await screen.findByText("Check the remote branch");
  expect(screen.queryByRole("button", { name: "Push" })).toBeNull();
  await waitFor(() => expect(operationFor(root.repoId)?.running).toBe(false));
});
it("requires an explicit Pull strategy", async () => {
  render(<Sync {...props} mode="pull" />);
  await ready();
  expect(
    (screen.getByRole("button", { name: "Pull" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  fireEvent.change(screen.getByRole("combobox", { name: "Pull strategy" }), {
    target: { value: "ffOnly" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Pull" }));
  await waitFor(() =>
    expect(sync.change).toHaveBeenCalledWith(
      root,
      {
        kind: "pull",
        remote: "origin",
        branch: "main",
        token: "remote",
        head: root.head,
        strategy: "ffOnly",
      },
      expect.any(String),
    ),
  );
  await waitFor(() => expect(operationFor(root.repoId)?.running).toBe(false));
});
it("requires separate confirmation before removing a remote", async () => {
  render(
    <Sync
      mode="remotes"
      root={root}
      projectId="project"
      visible
      refresh={props.refresh}
    />,
  );
  expect(screen.getByRole("region", { name: "Remotes" })).toBeTruthy();
  await ready();
  fireEvent.click(screen.getByRole("button", { name: "Remove remote…" }));
  expect(sync.change).not.toHaveBeenCalled();
  const confirmation = screen.getByRole("alertdialog");
  expect(confirmation.textContent).toContain("origin");
  fireEvent.click(within(confirmation).getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(sync.change).not.toHaveBeenCalled();
});
it("resets the push target and force when the branch changes while minimized", async () => {
  const view = render(<Sync {...props} />);
  await ready();
  const force = screen.getByRole("checkbox", {
    name: "Force Push",
  }) as HTMLInputElement;
  fireEvent.click(force);
  view.rerender(<Sync {...props} visible={false} />);
  vi.mocked(history.branches).mockResolvedValue([
    {
      name: "topic",
      refName: "refs/heads/topic",
      oid: root.head,
      kind: "local",
      current: true,
      upstream: "refs/remotes/origin/release",
    },
  ]);
  view.rerender(<Sync {...props} root={{ ...root, branch: "topic" }} />);
  await screen.findByDisplayValue("release");
  expect(force.checked).toBe(false);
});

it("keeps the outgoing view through minimize and revalidation without approving an old push", async () => {
  const view = render(<Sync {...props} />);
  await inspect();
  const outgoing = screen.getByText("Local work");
  view.rerender(<Sync {...props} visible={false} />);
  view.rerender(<Sync {...props} />);
  await waitFor(() => expect(sync.list).toHaveBeenCalledTimes(2));
  await ready();
  expect(screen.getByText("Local work")).toBe(outgoing);
  expect(screen.queryByRole("button", { name: "Push" })).toBeNull();
  expect(sync.preview).toHaveBeenCalledOnce();
  expect(sync.change).not.toHaveBeenCalled();
  await inspect();
  expect(screen.getByText("Local work")).toBe(outgoing);
});

it("keeps Preview Push disabled on the first frame after reopening", async () => {
  const firstFrame = vi.fn();
  function ObserveReopen() {
    useLayoutEffect(() => {
      firstFrame(
        document.querySelector<HTMLButtonElement>(".sync-preview")?.disabled,
      );
    }, []);
    return null;
  }
  const view = render(<Sync {...props} />);
  await ready();
  view.rerender(<Sync {...props} visible={false} />);
  view.rerender(
    <>
      <Sync {...props} />
      <ObserveReopen />
    </>,
  );
  expect(firstFrame).toHaveBeenCalledWith(true);
  await waitFor(() =>
    expect(document.querySelector(".sync-preview:enabled")).toBeTruthy(),
  );
});

it("discards outgoing content and force when the remote token changes while minimized", async () => {
  const view = render(<Sync {...props} />);
  await inspect();
  view.rerender(<Sync {...props} visible={false} />);
  vi.mocked(sync.list).mockResolvedValue([{ ...remote, token: "changed" }]);
  view.rerender(<Sync {...props} />);
  await waitFor(() => expect(screen.queryByText("Local work")).toBeNull());
  expect(screen.queryByRole("button", { name: "Push" })).toBeNull();
  expect(sync.change).not.toHaveBeenCalled();
});

it("preserves pull settings for the same target and clears strategy after HEAD changes", async () => {
  const view = render(<Sync {...props} mode="pull" />);
  await ready();
  fireEvent.change(screen.getByLabelText("Pull strategy"), {
    target: { value: "merge" },
  });
  view.rerender(<Sync {...props} mode="pull" visible={false} />);
  view.rerender(<Sync {...props} mode="pull" />);
  await waitFor(() => expect(sync.list).toHaveBeenCalledTimes(2));
  expect(
    (screen.getByLabelText("Pull strategy") as HTMLSelectElement).value,
  ).toBe("merge");
  view.rerender(
    <Sync {...props} mode="pull" root={{ ...root, head: "new" }} />,
  );
  await waitFor(() =>
    expect(
      (screen.getByLabelText("Pull strategy") as HTMLSelectElement).value,
    ).toBe(""),
  );
  expect(sync.change).not.toHaveBeenCalled();
});

it("retains a manually selected remote when only HEAD advances", async () => {
  vi.mocked(history.branches).mockResolvedValue([]);
  const view = render(<Sync {...props} />);
  await screen.findByRole("option", { name: "origin" });
  fireEvent.change(screen.getByLabelText("Remote"), {
    target: { value: "origin" },
  });
  fireEvent.click(screen.getByLabelText("Force Push"));
  view.rerender(<Sync {...props} root={{ ...root, head: "new" }} />);
  await waitFor(() =>
    expect(
      (screen.getByLabelText("Force Push") as HTMLInputElement).checked,
    ).toBe(false),
  );
  expect((screen.getByLabelText("Remote") as HTMLSelectElement).value).toBe(
    "origin",
  );
});

it("compares incoming commits with the last fetched upstream without starting a transfer", async () => {
  vi.mocked(history.branches).mockResolvedValue([
    {
      name: "main",
      refName: "refs/heads/main",
      oid: root.head,
      kind: "local",
      current: true,
      upstream: "refs/remotes/origin/stable",
    },
    {
      name: "origin/stable",
      refName: "refs/remotes/origin/stable",
      oid: "tracking",
      kind: "remote",
      current: false,
    },
  ]);
  const range = vi.spyOn(sync, "range").mockResolvedValue({
    ahead: 1,
    behind: 2,
    commits: [
      {
        oid: "tracking",
        subject: "Review incoming",
        author: "Peer",
        timestamp: 1,
        parents: [],
        refs: [],
        email: "",
      },
    ],
    truncated: false,
  });
  vi.spyOn(history, "details").mockResolvedValue({
    message: "Review incoming",
    files: [{ id: "p", path: "src/tracked.rs", oldPath: null, status: "M" }],
  });
  render(<Sync {...props} mode="pull" />);
  await ready();
  expect(screen.getByRole("heading", { name: /Pull.*fixture/ })).toBeTruthy();
  expect(screen.queryByLabelText("Remote branch")).toBeNull();
  await screen.findByText("tracked.rs");
  expect(screen.getByText(/1 ahead.*2 behind/)).toBeTruthy();
  expect(range).toHaveBeenCalledWith(root, root.head, "tracking", true);
  fireEvent.change(screen.getByLabelText("Upstream"), {
    target: { value: "elsewhere" },
  });
  expect(screen.queryByText("tracked.rs")).toBeNull();
  expect(sync.preview).not.toHaveBeenCalled();
  expect(sync.change).not.toHaveBeenCalled();
});

it("explains why Pull cannot run on a dirty worktree", async () => {
  render(
    <Sync
      {...props}
      root={{
        ...root,
        files: [{ id: "1", path: "note", xy: " M", oldPath: null }],
      }}
      mode="pull"
    />,
  );
  await ready();
  fireEvent.change(screen.getByLabelText("Pull strategy"), {
    target: { value: "merge" },
  });
  expect(screen.getByText(/Commit or stash/)).toBeTruthy();
  expect(
    (screen.getByRole("button", { name: "Pull" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
});

it("retries a failed tracking comparison on Refresh even when both tips are unchanged", async () => {
  vi.mocked(history.branches).mockResolvedValue([
    {
      name: "main",
      refName: "refs/heads/main",
      oid: root.head,
      kind: "local",
      current: true,
      upstream: "refs/remotes/origin/main",
    },
    {
      name: "origin/main",
      refName: "refs/remotes/origin/main",
      oid: "tracking",
      kind: "remote",
      current: false,
    },
  ]);
  const range = vi
    .spyOn(sync, "range")
    .mockRejectedValueOnce(Error("Comparison temporarily unavailable"))
    .mockResolvedValue({
      ahead: 1,
      behind: 0,
      commits: preview.commits,
      truncated: false,
    });
  render(<Sync {...props} />);
  await screen.findByText("Comparison temporarily unavailable");
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await screen.findByText("Local work");
  expect(range).toHaveBeenCalledTimes(2);
  expect(sync.preview).not.toHaveBeenCalled();
  expect(sync.change).not.toHaveBeenCalled();
});

it("uses the full workspace for local transfers and keeps confirmations modal", async () => {
  const onBusy = vi.fn();
  const { rerender } = render(<Sync {...props} inline onBusy={onBusy} />);
  await ready();
  expect(screen.getByRole("region", { name: "Push" })).toBeTruthy();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("button", { name: "Minimize" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
  expect(document.activeElement?.textContent).toContain("Push Commits");
  await waitFor(() => expect(onBusy).toHaveBeenLastCalledWith(false));
  fireEvent.click(screen.getByRole("checkbox", { name: "Force Push" }));
  vi.mocked(sync.preview).mockResolvedValue({ ...preview, force: true });
  await inspect();
  fireEvent.click(screen.getByRole("button", { name: "Push" }));
  expect(
    await screen.findByRole("dialog", { name: "Confirm Force Push" }),
  ).toBeTruthy();
  expect(sync.change).not.toHaveBeenCalled();
  rerender(<Sync {...props} inline visible={false} onBusy={onBusy} />);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("region", { name: "Push" })).toBeNull();
});
