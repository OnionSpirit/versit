import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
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
const view = (
  selection: Parameters<typeof CommitPanel>[0]["selection"] = { one: "all" },
) => (
  <CommitPanel
    root={root}
    selection={selection}
    tabId="test"
    onBusy={() => {}}
    onSuccess={() => {}}
    disabled={false}
    openHistory={() => {}}
  />
);
it("restores normal draft around amend and allows message-only amend", async () => {
  render(view({}));
  await waitFor(() =>
    expect(
      (screen.getByLabelText("Сообщение коммита") as HTMLTextAreaElement).value,
    ).toBe("Draft"),
  );
  fireEvent.click(screen.getByLabelText("Amend"));
  expect(
    (screen.getByLabelText("Сообщение коммита") as HTMLTextAreaElement).value,
  ).toBe("Old message");
  expect(
    (screen.getByText("Проверить Amend") as HTMLButtonElement).disabled,
  ).toBe(false);
  fireEvent.click(screen.getByLabelText("Amend"));
  expect(
    (screen.getByLabelText("Сообщение коммита") as HTMLTextAreaElement).value,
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
      (screen.getByText("Проверить коммит") as HTMLButtonElement).disabled,
    ).toBe(false),
  );
  fireEvent.click(screen.getByText("Проверить коммит"));
  await screen.findByText("Подтвердить коммит");
  expect(create).not.toHaveBeenCalled();
  expect(preview).toHaveBeenCalledWith(root, { one: "all" }, false, "Draft");
  fireEvent.click(screen.getByText("Создать коммит"));
  fireEvent.click(screen.getByText("Создание…"));
  await screen.findByText("Создан def");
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
      (screen.getByText("Проверить коммит") as HTMLButtonElement).disabled,
    ).toBe(false),
  );
  fireEvent.click(screen.getByText("Проверить коммит"));
  fireEvent.click(await screen.findByText("Создать коммит"));
  await screen.findByText("Hook declined");
  expect(
    (screen.getByLabelText("Сообщение коммита") as HTMLTextAreaElement).value,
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
  await screen.findByText("Черновик из ветки topic");
  fireEvent.change(screen.getByLabelText("Сообщение коммита"), {
    target: { value: "Edited here" },
  });
  expect(screen.queryByText("Черновик из ветки topic")).toBeNull();
  await waitFor(() =>
    expect(commits.saveDrafts).toHaveBeenCalledWith(
      root,
      expect.objectContaining({ message: "Edited here", branch: "main" }),
    ),
  );
});
