import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { Stash } from "./Stash";
import { stash } from "../../ipc/stash";
vi.mock("../PatchViewer", () => ({
  PatchViewer: ({ patch }: { patch: string }) => <pre>{patch}</pre>,
}));
const entry = {
  index: 0,
  oid: "a".repeat(40),
  message: "saved work",
  canDrop: true,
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
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    },
  });
  vi.spyOn(stash, "list").mockResolvedValue([entry]);
  vi.spyOn(stash, "diff").mockResolvedValue({
    patch: "saved diff",
    message: null,
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it("requires confirmation with the selected OID and allows cancellation", async () => {
  const change = vi
    .spyOn(stash, "change")
    .mockResolvedValue({ oid: entry.oid, conflicts: [] });
  render(<Stash root={root} close={() => {}} refresh={async () => {}} />);
  await screen.findByText("saved diff");
  fireEvent.click(screen.getByText("Удалить…"));
  expect(screen.getByText(entry.oid)).toBeTruthy();
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Отмена"));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Удалить…"));
  fireEvent.click(screen.getByText("Подтвердить удаление"));
  await waitFor(() =>
    expect(change).toHaveBeenCalledWith(root, {
      kind: "drop",
      index: 0,
      oid: entry.oid,
      confirmed: true,
    }),
  );
});
it("shows conflict paths and keeps the stash entry after apply", async () => {
  const change = vi
    .spyOn(stash, "change")
    .mockResolvedValue({ oid: entry.oid, conflicts: ["src/conflict.rs"] });
  render(<Stash root={root} close={() => {}} refresh={async () => {}} />);
  await screen.findByText("saved diff");
  fireEvent.click(screen.getByText("Применить и оставить в stash"));
  await screen.findByText("src/conflict.rs");
  await waitFor(() => expect(stash.list).toHaveBeenCalledTimes(2));
  await screen.findByText("saved work");
  expect(screen.getByRole("status").textContent).toContain("сохранена");
  expect(change).toHaveBeenCalledWith(root, {
    kind: "apply",
    index: 0,
    oid: entry.oid,
  });
});

it.each(["multiple entries", "unsupported storage"])(
  "disables drop for %s while keeping apply available",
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
        : [{ ...entry, canDrop: false }],
    );
    render(<Stash root={root} close={() => {}} refresh={async () => {}} />);
    await screen.findByText("saved diff");
    expect((screen.getByText("Удалить…") as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(
      screen.getByText(/Удаление доступно только для единственной записи/),
    ).toBeTruthy();
    expect(
      (screen.getByText("Применить и оставить в stash") as HTMLButtonElement)
        .disabled,
    ).toBe(false);
    fireEvent.click(screen.getByText("Удалить…"));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(change).not.toHaveBeenCalled();
  },
);
