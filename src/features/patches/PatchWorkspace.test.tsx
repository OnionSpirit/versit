import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { PatchWorkspace } from "./PatchWorkspace";
import { patches } from "../../ipc/patches";
import type { Project } from "../../ipc/repository";
vi.mock("../../ipc/patches", () => ({
  patches: {
    list: vi.fn(),
    read: vi.fn(),
    save: vi.fn(),
    delete: vi.fn(),
    create: vi.fn(),
    preview: vi.fn(),
    apply: vi.fn(),
  },
}));
vi.mock("../PatchViewer", () => ({
  PatchViewer: ({ patch }: { patch: string }) => (
    <pre data-testid="patch-preview">{patch}</pre>
  ),
}));
const root = {
  repoId: "root",
  generation: "1",
  path: "/project/one",
  head: "abc",
  branch: "main",
  files: [],
};
const project: Project = {
  repoId: "project",
  roots: [
    root,
    { ...root, repoId: "other", path: "/project/two", branch: "develop" },
  ],
  warnings: [],
};
const patch =
  "diff --git a/file b/file\n--- a/file\n+++ b/file\n@@ -1 +1 @@\n-old\n+new\n";
const entry = {
  id: "saved",
  name: "Fix file",
  created: 1,
  bytes: patch.length,
};
beforeEach(() => {
  vi.mocked(patches.list).mockResolvedValue([entry]);
  vi.mocked(patches.read).mockResolvedValue({ ...entry, patch });
  vi.mocked(patches.save).mockImplementation(async (_root, name, text, id) => ({
    ...entry,
    id: id ?? "created",
    name,
    patch: text,
  }));
  vi.mocked(patches.preview).mockResolvedValue({
    paths: ["file"],
    additions: 1,
    deletions: 1,
    token: "reviewed",
  });
  vi.mocked(patches.apply).mockResolvedValue();
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.open = true;
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.open = false;
    },
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});
async function open() {
  fireEvent.click(await screen.findByRole("button", { name: /Fix file/ }));
  await waitFor(() =>
    expect(
      (screen.getByLabelText("Patch text") as HTMLTextAreaElement).value,
    ).toBe(patch),
  );
}
it("saves an edited patch with physical Ctrl+S in another layout", async () => {
  render(<PatchWorkspace project={project} refresh={vi.fn()} />);
  await open();
  fireEvent.change(screen.getByLabelText("Patch text"), {
    target: { value: patch + "\n" },
  });
  fireEvent.keyDown(screen.getByLabelText("Patch text"), {
    key: "ы",
    code: "KeyS",
    ctrlKey: true,
  });
  await waitFor(() =>
    expect(patches.save).toHaveBeenCalledWith(
      root,
      "Fix file",
      patch + "\n",
      "saved",
    ),
  );
  expect(
    screen
      .getByRole("button", { name: "Save patch" })
      .classList.contains("patch-save-dirty"),
  ).toBe(false);
});
it("requires reviewed paths and confirmation, applies to the chosen repository and preserves the patch", async () => {
  const refresh = vi.fn().mockResolvedValue(undefined);
  render(<PatchWorkspace project={project} refresh={refresh} />);
  await open();
  expect(
    (screen.getByRole("button", { name: "Apply" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Check patch" }));
  await screen.findByTestId("patch-preview");
  await waitFor(() =>
    expect(
      (screen.getByRole("button", { name: "Apply" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false),
  );
  fireEvent.click(screen.getByRole("button", { name: "Apply" }));
  const dialog = screen.getByRole("dialog", { name: "Apply patch" });
  expect(dialog.textContent).toContain("main");
  expect(dialog.textContent).toContain("file");
  expect(patches.apply).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
  await waitFor(() =>
    expect(patches.apply).toHaveBeenCalledWith(root, patch, false, "reviewed"),
  );
  expect(refresh).toHaveBeenCalledOnce();
  expect(screen.getByTestId("patch-preview").textContent).toBe(patch);
  expect(patches.delete).not.toHaveBeenCalled();
});
it("invalidates a checked patch on text, reverse direction and repository generation changes", async () => {
  const view = render(<PatchWorkspace project={project} refresh={vi.fn()} />);
  await open();
  async function check() {
    fireEvent.click(screen.getByRole("button", { name: "Check patch" }));
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "Apply" }) as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
  }
  await check();
  fireEvent.click(screen.getByRole("checkbox", { name: "Reverse" }));
  expect(
    (screen.getByRole("button", { name: "Apply" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  await check();
  view.rerender(
    <PatchWorkspace
      project={{ ...project, roots: [{ ...root, generation: "2" }] }}
      refresh={vi.fn()}
    />,
  );
  expect(
    (screen.getByRole("button", { name: "Apply" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  await check();
  fireEvent.click(screen.getByRole("button", { name: "Text" }));
  fireEvent.change(screen.getByLabelText("Patch text"), {
    target: { value: patch + "\n" },
  });
  expect(
    (screen.getByRole("button", { name: "Apply" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
});
it("keeps dirty patch text until discard is confirmed and confirms deletion separately", async () => {
  render(<PatchWorkspace project={project} refresh={vi.fn()} />);
  await open();
  fireEvent.change(screen.getByLabelText("Patch name"), {
    target: { value: "Unsaved" },
  });
  fireEvent.click(screen.getByRole("button", { name: "New patch" }));
  const dialog = screen.getByRole("dialog", { name: "Unsaved patch" });
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  expect((screen.getByLabelText("Patch name") as HTMLInputElement).value).toBe(
    "Unsaved",
  );
  fireEvent.click(screen.getByRole("button", { name: "Delete patch" }));
  expect(patches.delete).not.toHaveBeenCalled();
  fireEvent.click(
    within(screen.getByRole("dialog", { name: "Delete patch" })).getByRole(
      "button",
      { name: "Delete" },
    ),
  );
  await waitFor(() =>
    expect(patches.delete).toHaveBeenCalledWith(root, "saved"),
  );
});
