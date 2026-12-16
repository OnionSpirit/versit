import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { Editor } from "./Editor";
import { editor } from "../../ipc/editor";
const updates = vi.hoisted(() => ({
  change: null as
    | null
    | ((update: {
        docChanged: boolean;
        state: { doc: { toString: () => string } };
      }) => void),
}));
vi.mock("codemirror", () => ({ basicSetup: [] }));
vi.mock("@codemirror/state", () => ({
  EditorState: {
    create: vi.fn(({ doc }) => ({ doc })),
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
      state = { doc: { length: 3 } };
      constructor() {}
      dispatch() {}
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
  vi.spyOn(editor, "external").mockResolvedValue(false);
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
  fireEvent.click(screen.getByText("Сравнить с диском"));
  await screen.findByText("external");
  expect(editor.reload).toHaveBeenCalledWith(root, file);
  expect(screen.getByText("Перечитать и заменить буфер")).toBeTruthy();
});
it("passes exact file identity to the external editor chooser", async () => {
  render(<Editor root={root} file={file} close={() => {}} saved={() => {}} />);
  fireEvent.click(screen.getByText("Во внешнем редакторе…"));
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
  expect((screen.getByText("Сохранить") as HTMLButtonElement).disabled).toBe(
    true,
  );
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
  fireEvent.click(screen.getByText("Сохранить"));
  await screen.findByText("Changed externally");
  expect(save).toHaveBeenCalledWith(root, file, "my edits");
  expect((screen.getByText("Сохранить") as HTMLButtonElement).disabled).toBe(
    true,
  );
  fireEvent.click(screen.getByText("Закрыть"));
  expect(close).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Продолжить редактирование"));
  fireEvent.click(screen.getByText("Сравнить с диском"));
  await screen.findByText("external");
  expect(screen.getByText(/Ваш буфер сохранён/)).toBeTruthy();
});

it("retains edits typed while a replacement read is pending", async () => {
  const save = vi.spyOn(editor, "save").mockResolvedValue(file);
  render(<Editor root={root} file={file} close={() => {}} saved={() => {}} />);
  fireEvent.click(screen.getByText("Сравнить с диском"));
  await screen.findByText("external");
  let resolve!: (value: typeof file) => void;
  vi.mocked(editor.reload).mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    }),
  );
  fireEvent.click(screen.getByText("Перечитать и заменить буфер"));
  act(() =>
    updates.change?.({
      docChanged: true,
      state: { doc: { toString: () => "new typing" } },
    }),
  );
  await act(async () => resolve({ ...file, text: "external", version: "v2" }));
  expect(screen.getByRole("alert").textContent).toContain(
    "буфер или файл изменился",
  );
  fireEvent.click(screen.getByText("Сохранить"));
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith(root, file, "new typing"),
  );
});

it("requires a fresh confirmation if disk changes after comparison", async () => {
  render(<Editor root={root} file={file} close={() => {}} saved={() => {}} />);
  fireEvent.click(screen.getByText("Сравнить с диском"));
  await screen.findByText("external");
  vi.mocked(editor.reload).mockResolvedValueOnce({
    ...file,
    text: "new disk",
    version: "v3",
  });
  fireEvent.click(screen.getByText("Перечитать и заменить буфер"));
  await screen.findByText("new disk");
  expect(screen.getByRole("alert").textContent).toContain(
    "буфер или файл изменился",
  );
  expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(file.path);
});
