import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { Integration as Merge } from "../replay/Integration";
import { history } from "../../ipc/history";
import { merge, type MergeState } from "../../ipc/merge";
const operation: MergeState = {
  kind: "merge",
  token: "token",
  head: "a".repeat(40),
  other: "b".repeat(40),
  conflicts: [],
  canContinue: true,
  canAbort: true,
  diagnostic: null,
};
const root = {
  repoId: "repo",
  generation: "1",
  head: operation.head,
  branch: "main",
  path: "/tmp/repo",
  files: [{ id: "file", path: "work.rs", oldPath: null, xy: "M." }],
  operation,
};
const props = {
  kind: "merge" as const,
  refresh: async () => {},
  resolve: () => {},
};
beforeEach(() => {
  vi.spyOn(history, "branches").mockResolvedValue([
    {
      name: "main",
      refName: "refs/heads/main",
      oid: operation.head!,
      kind: "local",
      current: true,
    },
    {
      name: "topic",
      refName: "refs/heads/topic",
      oid: "b".repeat(40),
      kind: "local",
      current: false,
    },
  ]);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it("requires separate loss confirmation before abort and permits cancellation", async () => {
  const change = vi.spyOn(merge, "change").mockResolvedValue();
  render(<Merge {...props} root={root} />);
  expect(screen.getByRole("region", { name: "Merge" })).toBeTruthy();
  fireEvent.click(screen.getByText("Abort merge…"));
  expect(screen.getByRole("alertdialog").textContent).toContain("may be lost");
  expect(screen.getByRole("alertdialog").textContent).toContain("work.rs");
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Go back"));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  fireEvent.click(screen.getByText("Abort merge…"));
  fireEvent.click(screen.getByText("Confirm abort"));
  await waitFor(() =>
    expect(change).toHaveBeenCalledWith(root, {
      kind: "abort",
      token: "token",
      confirmed: true,
    }),
  );
});
it("has no false Continue for conflicts left by stash apply", () => {
  render(
    <Merge
      {...props}
      root={{
        ...root,
        operation: {
          ...operation,
          kind: "unmerged",
          canContinue: false,
          canAbort: false,
          conflicts: ["work.rs"],
        },
      }}
    />,
  );
  expect(screen.queryByText("Complete merge…")).toBeNull();
  expect(screen.queryByText("Abort merge…")).toBeNull();
  expect(screen.getByText("Resolve")).toBeTruthy();
});
it("invalidates an open confirmation when operation token changes", () => {
  const view = render(<Merge {...props} root={root} />);
  fireEvent.click(screen.getByText("Complete merge…"));
  expect(screen.getByRole("alertdialog")).toBeTruthy();
  view.rerender(
    <Merge
      {...props}
      root={{ ...root, operation: { ...operation, token: "new" } }}
    />,
  );
  expect(screen.queryByRole("alertdialog")).toBeNull();
});
it("starts only after showing the exact preview", async () => {
  const idleRoot = {
    ...root,
    files: [],
    operation: {
      ...operation,
      kind: "idle" as const,
      canContinue: false,
      canAbort: false,
    },
  };
  vi.spyOn(merge, "preview").mockResolvedValue({
    source: "refs/heads/topic",
    oid: "b".repeat(40),
    head: operation.head!,
    mode: "merge",
    paths: ["work.rs"],
    token: "preview-token",
  });
  const change = vi.spyOn(merge, "change").mockResolvedValue();
  render(<Merge {...props} root={idleRoot} />);
  const source = await screen.findByRole("region", { name: "Merge from" });
  await screen.findAllByRole("button", { name: "topic" });
  fireEvent.click(source.querySelector('[data-ref="refs/heads/topic"]')!);
  fireEvent.click(screen.getByText("Preview merge"));
  await screen.findByText("Start merge");
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Start merge"));
  await waitFor(() =>
    expect(change).toHaveBeenCalledWith(idleRoot, {
      kind: "start",
      source: "refs/heads/topic",
      token: "preview-token",
    }),
  );
});

it("retains a failed merge after leaving the tab and blocks a second write", async () => {
  let reject!: (e: Error) => void;
  const change = vi.spyOn(merge, "change").mockImplementation(
    () =>
      new Promise<void>((_, fail) => {
        reject = fail;
      }),
  );
  const refresh = vi.fn().mockResolvedValue(undefined);
  const view = render(<Merge {...props} root={root} refresh={refresh} />);
  fireEvent.click(screen.getByText("Abort merge…"));
  fireEvent.click(screen.getByText("Confirm abort"));
  view.unmount();
  const next = render(<Merge {...props} root={root} />);
  expect((screen.getByText("Abort merge…") as HTMLButtonElement).disabled).toBe(
    true,
  );
  next.unmount();
  reject(new Error("Rejected by Git"));
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  render(<Merge {...props} root={root} />);
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Rejected by Git",
  );
  expect(change).toHaveBeenCalledOnce();
});
