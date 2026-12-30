import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@ui-test";
import { operationFor } from "../sync/operations";
import { OverlayTile } from "../../shared/OverlayTile";
import { CommitPanel } from "./CommitPanel";
import { commits } from "../../ipc/commit";
import { forgetState } from "../../tabs";
const root = {
  repoId: "repo",
  generation: "1",
  path: "/tmp/project",
  branch: "main",
  head: "abc",
  files: [],
};
const info = {
  canCommit: true,
  reason: null,
  message: "Old message",
  files: ["one"],
  published: false,
};
beforeEach(() => {
  vi.spyOn(commits, "info").mockResolvedValue(info);
  vi.spyOn(commits, "drafts").mockResolvedValue({
    message: "Draft",
    amend: "",
    head: null,
  });
  vi.spyOn(commits, "saveDrafts").mockResolvedValue();
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    },
  });
});
afterEach(() => {
  cleanup();
  forgetState("test");
  vi.restoreAllMocks();
});
const panelProps = (
  selection: Parameters<typeof CommitPanel>[0]["selection"] = { one: "all" },
) => ({
  root,
  selection,
  tabId: "test",
  onBusy: () => {},
  onSuccess: () => {},
  disabled: false,
  openHistory: () => {},
});
const view = (selection?: Parameters<typeof CommitPanel>[0]["selection"]) => (
  <CommitPanel {...panelProps(selection)} />
);
it("restores normal draft around amend and allows message-only amend", async () => {
  render(view({}));
  await waitFor(() =>
    expect(
      (screen.getByLabelText("Commit message") as HTMLTextAreaElement).value,
    ).toBe("Draft"),
  );
  fireEvent.click(screen.getByLabelText("Amend"));
  expect(
    (screen.getByLabelText("Commit message") as HTMLTextAreaElement).value,
  ).toBe("Old message");
  expect((screen.getByText("Amend commit") as HTMLButtonElement).disabled).toBe(
    false,
  );
  fireEvent.click(screen.getByLabelText("Amend"));
  expect(
    (screen.getByLabelText("Commit message") as HTMLTextAreaElement).value,
  ).toBe("Draft");
});
it("requires confirmation and submits a token once", async () => {
  const preview = vi.spyOn(commits, "preview").mockResolvedValue({
    token: "token",
    patch: "+new",
    files: ["one"],
    published: false,
  });
  const create = vi.spyOn(commits, "create").mockResolvedValue("def");
  render(view());
  await waitFor(() =>
    expect(
      (screen.getByRole("button", { name: "Commit" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false),
  );
  fireEvent.click(screen.getByRole("button", { name: "Commit" }));
  await screen.findByText("Confirm commit");
  expect(create).not.toHaveBeenCalled();
  expect(preview).toHaveBeenCalledWith(
    root,
    { one: "all" },
    false,
    "Draft",
    false,
  );
  fireEvent.click(screen.getByText("Create commit"));
  fireEvent.click(screen.getByText("Creating…"));
  await screen.findByText("Created def");
  fireEvent.click(screen.getByLabelText("Dismiss result"));
  expect(operationFor(root.repoId)).toBeUndefined();
  expect(create).toHaveBeenCalledTimes(1);
});
it("keeps the message after a rejected commit", async () => {
  vi.spyOn(commits, "preview").mockResolvedValue({
    token: "token",
    patch: "+new",
    files: ["one"],
    published: false,
  });
  vi.spyOn(commits, "create").mockRejectedValue({ message: "Hook declined" });
  render(view());
  await waitFor(() =>
    expect(
      (screen.getByRole("button", { name: "Commit" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false),
  );
  fireEvent.click(screen.getByRole("button", { name: "Commit" }));
  fireEvent.click(await screen.findByText("Create commit"));
  await screen.findByText("Hook declined");
  expect(
    (screen.getByLabelText("Commit message") as HTMLTextAreaElement).value,
  ).toBe("Draft");
});

it("identifies the source branch of a restored message until it is edited", async () => {
  vi.mocked(commits.drafts).mockResolvedValue({
    message: "Continue work",
    branch: "topic",
    amend: "",
    head: null,
  });
  render(view());
  await screen.findByText("Draft from branch topic");
  fireEvent.change(screen.getByLabelText("Commit message"), {
    target: { value: "Edited here" },
  });
  expect(screen.queryByText("Draft from branch topic")).toBeNull();
  await waitFor(() =>
    expect(commits.saveDrafts).toHaveBeenCalledWith(
      root,
      expect.objectContaining({ message: "Edited here", branch: "main" }),
    ),
  );
});
it("focuses the local message on open and restore without losing its draft", async () => {
  const tile = (visible: boolean) => (
    <OverlayTile
      title="Commit"
      className="local-commit-tile"
      visible={visible}
      close={vi.fn()}
      minimize={vi.fn()}
    >
      <CommitPanel {...panelProps()} local />
    </OverlayTile>
  );
  const { rerender } = render(tile(true));
  const field = screen.getByLabelText("Commit message") as HTMLTextAreaElement;
  expect(document.activeElement).toBe(field);
  fireEvent.change(field, { target: { value: "Session draft" } });
  fireEvent.click(screen.getByLabelText("Minimize"));
  rerender(tile(false));
  field.blur();
  rerender(tile(true));
  expect(document.activeElement).toBe(field);
  expect(field.value).toBe("Session draft");
  await waitFor(() => expect(commits.info).toHaveBeenCalled());
  expect(commits.drafts).not.toHaveBeenCalled();
});
it("keeps local drafts private and finishes after the tile closes", async () => {
  const preview = vi.spyOn(commits, "preview").mockResolvedValue({
    token: "local",
    patch: "+edit",
    files: ["one"],
    published: false,
  });
  let done!: (oid: string) => void;
  const create = vi.spyOn(commits, "create").mockImplementation(
    () =>
      new Promise<string>((resolve) => {
        done = resolve;
      }),
  );
  const refreshLocal = vi.fn().mockResolvedValue(undefined);
  const panel = render(
    <CommitPanel {...panelProps()} local refreshLocal={refreshLocal} />,
  );
  fireEvent.change(screen.getByLabelText("Commit message"), {
    target: { value: "local message" },
  });
  await waitFor(() =>
    expect(
      (screen.getByRole("button", { name: "Commit" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false),
  );
  fireEvent.click(screen.getByRole("button", { name: "Commit" }));
  fireEvent.click(await screen.findByText("Create commit"));
  await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
  expect(preview).toHaveBeenCalledWith(
    root,
    { one: "all" },
    false,
    "local message",
    true,
  );
  expect(screen.queryByRole("dialog")).toBeNull();
  panel.unmount();
  done("new-oid");
  await waitFor(() => expect(refreshLocal).toHaveBeenCalledTimes(1));
  expect(commits.drafts).not.toHaveBeenCalled();
  expect(commits.saveDrafts).not.toHaveBeenCalled();
});

it("does not restore closed local messages from the tab cache", async () => {
  const local = <CommitPanel {...panelProps()} local />;
  const first = render(local);
  fireEvent.change(screen.getByLabelText("Commit message"), {
    target: { value: "only this tile" },
  });
  first.unmount();
  render(local);
  expect(
    (screen.getByLabelText("Commit message") as HTMLTextAreaElement).value,
  ).toBe("");
});

it("discards a preview that arrives after minimizing the local tile", async () => {
  let finish!: (value: Awaited<ReturnType<typeof commits.preview>>) => void;
  vi.spyOn(commits, "preview").mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const content = (disabled: boolean) => (
    <CommitPanel {...panelProps()} local disabled={disabled} />
  );
  const panel = render(content(false));
  fireEvent.change(screen.getByLabelText("Commit message"), {
    target: { value: "kept" },
  });
  const button = screen.getByRole("button", {
    name: "Commit",
  }) as HTMLButtonElement;
  await waitFor(() => expect(button.disabled).toBe(false));
  fireEvent.click(button);
  panel.rerender(content(true));
  panel.rerender(content(false));
  finish({ token: "old", files: ["one"], patch: "+edit", published: false });
  await waitFor(() => expect(button.disabled).toBe(false));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(
    (screen.getByLabelText("Commit message") as HTMLTextAreaElement).value,
  ).toBe("kept");
});
