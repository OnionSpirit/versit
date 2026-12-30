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
import { Editor } from "./Editor";
import { editor } from "../../ipc/editor";
vi.mock("../../WindowControls", () => ({ WindowControls: () => null }));
const updates = vi.hoisted(() => ({
  change: null as
    | null
    | ((update: {
        docChanged: boolean;
        state: { doc: { toString: () => string } };
      }) => void),
}));
vi.mock("codemirror", () => ({ basicSetup: [] }));
vi.mock("./conflictHighlighting", () => ({ conflictHighlighting: () => [] }));
vi.mock("@codemirror/state", () => ({
  EditorState: {
    create: vi.fn(({ doc }) => ({ doc })),
    fromJSON: vi.fn(({ doc }) => ({ doc })),
    readOnly: { of: () => [] },
  },
  Compartment: class {
    of() {
      return [];
    }
    reconfigure() {
      return [];
    }
  },
}));
vi.mock("@codemirror/view", () => ({
  keymap: { of: () => [] },
  EditorView: Object.assign(
    class {
      state = {
        doc: { length: 3, toString: () => "old" },
        toJSON: () => ({ doc: "draft" }),
      };
      constructor({ state }: { state: { doc: string } }) {
        this.state.doc = {
          length: state.doc.length,
          toString: () => state.doc,
        };
      }
      dispatch() {}
      focus() {}
      destroy() {}
    },
    {
      theme: () => [],
      contentAttributes: { of: () => [] },
      updateListener: {
        of: (f: typeof updates.change) => {
          updates.change = f;
          return [];
        },
      },
    },
  ),
}));
const file = {
  id: "f",
  path: "src/file.rs",
  text: "old",
  version: "v",
  readOnly: null,
  bom: false,
  eol: "LF",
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
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.removeAttribute("open");
    },
  });
  vi.spyOn(editor, "external").mockResolvedValue(false);
  vi.spyOn(editor, "listExternal").mockResolvedValue([
    { id: "org.editor", name: "Text Editor" },
  ]);
  vi.spyOn(editor, "reload").mockResolvedValue({
    ...file,
    text: "external",
    version: "v2",
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it("shows a disk comparison without replacing the initial buffer", async () => {
  render(<Editor root={root} file={file} close={() => {}} saved={() => {}} />);
  fireEvent.click(screen.getByText("Compare with disk"));
  await screen.findByText("external");
  expect(editor.reload).toHaveBeenCalledWith(root, file);
  expect(screen.getByText("Reload and replace buffer")).toBeTruthy();
});
it("passes exact file identity to the external editor chooser", async () => {
  render(<Editor root={root} file={file} close={() => {}} saved={() => {}} />);
  fireEvent.click(screen.getByText("Open in external editor…"));
  await waitFor(() => expect(editor.external).toHaveBeenCalledWith(root, file));
});
it("keeps unsupported files read only", () => {
  render(
    <Editor
      root={root}
      file={{ ...file, readOnly: "Unsupported encoding" }}
      close={() => {}}
      saved={() => {}}
    />,
  );
  expect(screen.getByText("Unsupported encoding")).toBeTruthy();
  expect((screen.getByText("Save") as HTMLButtonElement).disabled).toBe(true);
});

it("retains edited text after a stale save and requires explicit disk replacement", async () => {
  const save = vi
    .spyOn(editor, "save")
    .mockRejectedValue({ code: "staleFile", message: "Changed externally" });
  const close = vi.fn();
  render(<Editor root={root} file={file} close={close} saved={() => {}} />);
  act(() =>
    updates.change?.({
      docChanged: true,
      state: { doc: { toString: () => "my edits" } },
    }),
  );
  fireEvent.click(screen.getByText("Save"));
  await screen.findByText("Changed externally");
  expect(save).toHaveBeenCalledWith(root, file, "my edits");
  expect((screen.getByText("Save") as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByText("Close"));
  expect(close).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Close prompt" }));
  fireEvent.click(screen.getByText("Compare with disk"));
  await screen.findByText("external");
  expect(screen.getByText(/Your buffer is preserved/)).toBeTruthy();
});

it("retains edits typed while a replacement read is pending", async () => {
  const save = vi.spyOn(editor, "save").mockResolvedValue(file);
  render(<Editor root={root} file={file} close={() => {}} saved={() => {}} />);
  fireEvent.click(screen.getByText("Compare with disk"));
  await screen.findByText("external");
  let resolve!: (value: typeof file) => void;
  vi.mocked(editor.reload).mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    }),
  );
  fireEvent.click(screen.getByText("Reload and replace buffer"));
  act(() =>
    updates.change?.({
      docChanged: true,
      state: { doc: { toString: () => "new typing" } },
    }),
  );
  await act(async () => resolve({ ...file, text: "external", version: "v2" }));
  expect(screen.getByRole("alert").textContent).toContain(
    "buffer or file changed",
  );
  fireEvent.click(screen.getByText("Save"));
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith(root, file, "new typing"),
  );
});

it("requires a fresh confirmation if disk changes after comparison", async () => {
  render(<Editor root={root} file={file} close={() => {}} saved={() => {}} />);
  fireEvent.click(screen.getByText("Compare with disk"));
  await screen.findByText("external");
  vi.mocked(editor.reload).mockResolvedValueOnce({
    ...file,
    text: "new disk",
    version: "v3",
  });
  fireEvent.click(screen.getByText("Reload and replace buffer"));
  await screen.findByText("new disk");
  expect(screen.getByRole("alert").textContent).toContain(
    "buffer or file changed",
  );
  expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(file.path);
});

const workspace = () => ({
  detached: false,
  detach: vi.fn().mockResolvedValue(undefined),
  ready: vi.fn(),
  draft: { text: "draft", history: "{}" },
});
it("opens the workspace editor without a modal and keeps its draft on cancelled navigation", () => {
  const close = vi.fn(),
    options = workspace();
  render(
    <Editor
      root={root}
      file={file}
      close={close}
      saved={() => {}}
      workspace={options}
    />,
  );
  expect(document.querySelector("dialog.file-editor")).toBeNull();
  expect(options.ready).toHaveBeenCalledOnce();
  expect(screen.queryByText("Undo edit")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Back to Diff" }));
  expect(close).not.toHaveBeenCalled();
  expect(screen.getByText("There are unsaved changes.")).toBeTruthy();
  expect(screen.queryByText("Keep editing")).toBeNull();
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "Discard" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Close prompt" }));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Back to Diff" }));
  fireEvent.click(screen.getByText("Discard"));
  expect(close).toHaveBeenCalledOnce();
});
it("saves before leaving and keeps the editor open after a failed save", async () => {
  const close = vi.fn();
  const save = vi
    .spyOn(editor, "save")
    .mockRejectedValueOnce(new Error("Disk unavailable"))
    .mockResolvedValueOnce({ ...file, text: "draft", version: "v2" });
  render(
    <Editor
      root={root}
      file={file}
      close={close}
      saved={() => {}}
      workspace={workspace()}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Back to Diff" }));
  fireEvent.click(within(screen.getByRole("alertdialog")).getByText("Save"));
  await screen.findByText("Disk unavailable");
  expect(close).not.toHaveBeenCalled();
  fireEvent.click(within(screen.getByRole("alertdialog")).getByText("Save"));
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(save).toHaveBeenLastCalledWith(root, file, "draft");
});
it("detaches the exact unsaved buffer and retains it if detaching fails", async () => {
  const options = workspace();
  options.detach.mockRejectedValue(new Error("Cannot detach"));
  render(
    <Editor
      root={root}
      file={file}
      close={() => {}}
      saved={() => {}}
      workspace={options}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Detach editor" }));
  await screen.findByText("Cannot detach");
  expect(options.detach).toHaveBeenCalledWith(file, options.draft);
  expect(
    (screen.getByRole("button", { name: "Save" }) as HTMLButtonElement)
      .disabled,
  ).toBe(false);
});
it("lists installed editors and launches the chosen editor for this file", async () => {
  render(
    <Editor
      root={root}
      file={file}
      close={() => {}}
      saved={() => {}}
      workspace={workspace()}
    />,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Open in external editor…" }),
  );
  fireEvent.click(await screen.findByText("Text Editor"));
  await waitFor(() =>
    expect(editor.external).toHaveBeenCalledWith(root, file, "org.editor"),
  );
});

it("blocks overlapping actions until the workspace releases the file", async () => {
  let reject!: (e: Error) => void;
  const close = vi.fn(
    () =>
      new Promise<void>((_, failed) => {
        reject = failed;
      }),
  );
  render(
    <Editor
      root={root}
      file={file}
      close={close}
      saved={() => {}}
      workspace={{ ...workspace(), draft: { text: file.text, history: "{}" } }}
    />,
  );
  const back = screen.getByRole("button", {
    name: "Back to Diff",
  }) as HTMLButtonElement;
  fireEvent.click(back);
  expect(back.disabled).toBe(true);
  fireEvent.click(back);
  expect(close).toHaveBeenCalledOnce();
  reject(new Error("Cannot close"));
  await screen.findByText("Cannot close");
  expect(back.disabled).toBe(false);
});

it.each(["s", "ы"])(
  "saves the workspace with physical Ctrl+S from any pane in layout %s",
  async (key) => {
    const saved = vi
      .spyOn(editor, "save")
      .mockResolvedValue({ ...file, text: "changed", version: "next" });
    render(
      <Editor
        root={root}
        file={file}
        close={() => {}}
        saved={() => {}}
        workspace={workspace()}
      />,
    );
    act(() =>
      updates.change!({
        docChanged: true,
        state: { doc: { toString: () => "changed" } },
      }),
    );
    fireEvent.keyDown(document.querySelector(".editor-workspace")!, {
      key,
      code: "KeyS",
      ctrlKey: true,
    });
    await waitFor(() =>
      expect(saved).toHaveBeenCalledWith(root, file, "changed"),
    );
  },
);

it("stages a verified external resolution while keeping saving read only", async () => {
  const stage = vi.spyOn(editor, "stage").mockResolvedValue();
  const close = vi.fn();
  const resolution = {
    ...file,
    readOnly: "Saving this file requires an external editor on this platform.",
    canStage: true,
    conflict: {
      base: { oid: "a", text: "base" },
      ours: { oid: "b", text: "ours" },
      theirs: { oid: "c", text: "theirs" },
      token: "token",
    },
  };
  render(
    <Editor root={root} file={resolution} close={close} saved={() => {}} />,
  );
  expect(
    (screen.getByRole("button", { name: "Save" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  const button = screen.getByRole("button", { name: "Mark as resolved" });
  expect((button as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(button);
  await waitFor(() => expect(stage).toHaveBeenCalledWith(root, resolution));
  expect(close).toHaveBeenCalled();
});

it("keeps unsafe external resolutions unavailable for staging", () => {
  const resolution = {
    ...file,
    readOnly: "Unsupported encoding",
    canStage: false,
    conflict: {
      base: { oid: "a", text: "base" },
      ours: { oid: "b", text: "ours" },
      theirs: { oid: "c", text: "theirs" },
      token: "token",
    },
  };
  render(
    <Editor root={root} file={resolution} close={() => {}} saved={() => {}} />,
  );
  expect(
    (
      screen.getByRole("button", {
        name: "Mark as resolved",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
});
