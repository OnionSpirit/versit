import type * as UI from "@ui/bindings";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@ui-test";
import { ConflictWindow } from "./ConflictWindow";
import { editor } from "../../ipc/editor";
import { repositories, type Snapshot } from "../../ipc/repository";
import { history } from "../../ipc/history";
import { replay } from "../../ipc/replay";

const windowEvents = vi.hoisted(
  () => new Map<string, (event: { payload: unknown }) => void>(),
);
const closeWindow = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ close: closeWindow }),
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  isTauri: () => true,
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(
    async (name: string, handler: (event: { payload: unknown }) => void) => {
      windowEvents.set(name, handler);
      return () => windowEvents.delete(name);
    },
  ),
}));
vi.mock("../../WindowControls", () => ({ WindowControls: () => null }));
vi.mock("../editor/Editor", () => ({
  Editor: ({
    file,
    close,
    workspace,
  }: {
    file: { path: string };
    close: () => void;
    workspace: {
      resolver: {
        sidebar: UI.View;
        resolved: () => void;
        onBusy?: (busy: boolean) => void;
      };
    };
  }) => (
    <section>
      {workspace.resolver.sidebar}
      <h2>{file.path}</h2>
      <button onClick={close}>Close active editor</button>
      <button
        onClick={() => {
          workspace.resolver.onBusy?.(true);
          workspace.resolver.resolved();
        }}
      >
        Stage active file
      </button>
    </section>
  ),
}));
const entries = ["src/a.ts", "src/b.ts"].map((path, i) => ({
  id: String(i),
  path,
  oldPath: null,
  xy: "UU",
}));
const root: Snapshot = {
  repoId: "repo",
  path: "/tmp/repo",
  head: "head",
  branch: "topic",
  generation: "1",
  files: entries,
  operation: {
    kind: "rebase",
    head: "head",
    other: "incoming",
    token: "operation",
    conflicts: entries.map((entry) => entry.path),
    canContinue: false,
    canAbort: true,
    diagnostic: null,
  },
};
let snapshot: Snapshot;
beforeEach(() => {
  closeWindow.mockClear();
  windowEvents.clear();
  snapshot = structuredClone(root);
  vi.spyOn(repositories, "refresh").mockImplementation(async () => ({
    repoId: "project",
    roots: [snapshot],
    warnings: [],
  }));
  vi.spyOn(editor, "open").mockImplementation(async (_, id) => ({
    id: id!,
    path: entries.find((entry) => entry.id === id)!.path,
    text: "conflict",
    version: "file-version",
    bom: false,
    eol: "LF",
    readOnly: null,
  }));
  vi.spyOn(editor, "close").mockResolvedValue();
  vi.spyOn(history, "details").mockResolvedValue({
    message: "The conflicting commit",
    files: [],
  });
  vi.spyOn(replay, "change").mockResolvedValue();
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    },
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it("keeps a second Resolve request while the automatic window loads", async () => {
  render(<ConflictWindow projectId="project" repoId="repo" fileId="0" />);
  expect(editor.open).not.toHaveBeenCalled();
  windowEvents.get("conflict-file-requested")!({ payload: "1" });
  expect(closeWindow).not.toHaveBeenCalled();
  await screen.findByRole("heading", { name: "src/b.ts" });
  expect(editor.open).toHaveBeenCalledTimes(1);
  expect(editor.open).toHaveBeenCalledWith(snapshot, "1");
});
it("checks an abort received during startup against the loaded operation", async () => {
  render(<ConflictWindow projectId="project" repoId="repo" />);
  windowEvents.get("conflict-abort-requested")!({
    payload: { generation: "old", token: "operation" },
  });
  expect(closeWindow).not.toHaveBeenCalled();
  await screen.findByText(
    "The operation changed. Refresh the conflict list and review it again.",
  );
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(replay.change).not.toHaveBeenCalled();
});
it("opens the requested conflict and defers file switching until the active editor closes", async () => {
  render(<ConflictWindow projectId="project" repoId="repo" fileId="1" />);
  await screen.findByRole("heading", { name: "src/b.ts" });
  expect(editor.open).toHaveBeenCalledWith(snapshot, "1");
  fireEvent.click(screen.getByRole("button", { name: /a.ts/ }));
  expect(editor.open).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Close active editor" }));
  await screen.findByRole("heading", { name: "src/a.ts" });
  expect(editor.close).toHaveBeenCalledWith(
    snapshot,
    expect.objectContaining({ id: "1" }),
  );
  expect(editor.open).toHaveBeenLastCalledWith(snapshot, "0");
});
it("continues a resolved rebase only after confirming the captured generation and token", async () => {
  snapshot = {
    ...root,
    files: [],
    operation: { ...root.operation!, conflicts: [], canContinue: true },
  };
  render(<ConflictWindow projectId="project" repoId="repo" />);
  fireEvent.click(await screen.findByRole("button", { name: "Continue…" }));
  expect(replay.change).not.toHaveBeenCalled();
  expect(
    screen
      .getByRole("alertdialog", { name: "Confirm operation" })
      .hasAttribute("open"),
  ).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  await waitFor(() =>
    expect(replay.change).toHaveBeenCalledWith(snapshot, {
      kind: "continue",
      token: "operation",
      confirmed: true,
    }),
  );
});
it("closes the resolved file session before opening the next unresolved file", async () => {
  render(<ConflictWindow projectId="project" repoId="repo" />);
  await screen.findByRole("heading", { name: "src/a.ts" });
  snapshot = { ...snapshot, generation: "2", files: [entries[1]] };
  fireEvent.click(screen.getByRole("button", { name: "Stage active file" }));
  await screen.findByRole("heading", { name: "src/b.ts" });
  expect(editor.close).toHaveBeenCalledWith(
    root,
    expect.objectContaining({ id: "0" }),
  );
  expect(editor.open).toHaveBeenLastCalledWith(snapshot, "1");
});

it("unblocks operation controls after staging the last file", async () => {
  render(<ConflictWindow projectId="project" repoId="repo" />);
  await screen.findByRole("heading", { name: "src/a.ts" });
  snapshot = {
    ...snapshot,
    generation: "2",
    files: [],
    operation: { ...snapshot.operation!, conflicts: [], canContinue: true },
  };
  fireEvent.click(screen.getByRole("button", { name: "Stage active file" }));
  await screen.findByRole("heading", { name: "All files resolved" });
  expect(
    screen.getByRole<HTMLButtonElement>("button", { name: "Continue…" })
      .disabled,
  ).toBe(false);
});

it("routes an external abort through the active editor and captures the original operation", async () => {
  render(<ConflictWindow projectId="project" repoId="repo" />);
  await screen.findByRole("heading", { name: "src/a.ts" });
  windowEvents.get("conflict-abort-requested")!({
    payload: { generation: "1", token: "operation" },
  });
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(replay.change).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Close active editor" }));
  await screen.findByRole("alertdialog", { name: "Confirm operation" });
  fireEvent.click(screen.getByRole("button", { name: "Abort" }));
  await waitFor(() =>
    expect(replay.change).toHaveBeenCalledWith(root, {
      kind: "abort",
      token: "operation",
      confirmed: true,
    }),
  );
});
it("rejects an external abort whose captured generation or operation changed", async () => {
  snapshot = {
    ...root,
    files: [],
    operation: { ...root.operation!, conflicts: [] },
  };
  render(<ConflictWindow projectId="project" repoId="repo" />);
  await screen.findByRole("heading", { name: "All files resolved" });
  windowEvents.get("conflict-abort-requested")!({
    payload: { generation: "old", token: "operation" },
  });
  await screen.findByText(
    "The operation changed. Refresh the conflict list and review it again.",
  );
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(replay.change).not.toHaveBeenCalled();
});
it("continues a resolved revert through the sequencer", async () => {
  snapshot = {
    ...root,
    files: [],
    operation: {
      ...root.operation!,
      kind: "revert",
      conflicts: [],
      canContinue: true,
    },
  };
  render(<ConflictWindow projectId="project" repoId="repo" />);
  fireEvent.click(await screen.findByRole("button", { name: "Continue…" }));
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  await waitFor(() =>
    expect(replay.change).toHaveBeenCalledWith(snapshot, {
      kind: "continue",
      token: "operation",
      confirmed: true,
    }),
  );
});
