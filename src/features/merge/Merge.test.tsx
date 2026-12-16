import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { Merge } from "./Merge";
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
const props = { close: () => {}, refresh: async () => {}, resolve: () => {} };
beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    },
  });
  vi.spyOn(history, "branches").mockResolvedValue([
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
  fireEvent.click(screen.getByText("Отменить слияние…"));
  expect(screen.getByRole("alertdialog").textContent).toContain(
    "могут быть потеряны",
  );
  expect(screen.getByRole("alertdialog").textContent).toContain("work.rs");
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Вернуться"));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  fireEvent.click(screen.getByText("Отменить слияние…"));
  fireEvent.click(screen.getByText("Подтвердить отмену"));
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
  expect(screen.queryByText("Завершить слияние…")).toBeNull();
  expect(screen.queryByText("Отменить слияние…")).toBeNull();
  expect(screen.getByText("Разрешить")).toBeTruthy();
});
it("invalidates an open confirmation when operation token changes", () => {
  const view = render(<Merge {...props} root={root} />);
  fireEvent.click(screen.getByText("Завершить слияние…"));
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
  await screen.findByRole("option", { name: "refs/heads/topic" });
  fireEvent.change(screen.getByRole("combobox"), {
    target: { value: "refs/heads/topic" },
  });
  fireEvent.click(screen.getByText("Проверить слияние"));
  await screen.findByText("Начать слияние");
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Начать слияние"));
  await waitFor(() =>
    expect(change).toHaveBeenCalledWith(idleRoot, {
      kind: "start",
      source: "refs/heads/topic",
      token: "preview-token",
    }),
  );
});
