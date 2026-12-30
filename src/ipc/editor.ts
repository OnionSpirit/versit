import { invoke } from "@tauri-apps/api/core";
import type { Snapshot } from "./repository";

type Side = { oid: string; text: string };
export type Sides = { base: Side; ours: Side; theirs: Side; token: string };
export type EditorFile = {
  conflict?: Sides | null;
  id: string;
  path: string;
  text: string;
  version: string;
  readOnly: string | null;
  canStage?: boolean;
  bom: boolean;
  eol: string;
};
export type EditorDraft = { text: string; history: string };
export type EditorSession = {
  root: Pick<Snapshot, "repoId" | "path">;
  file: EditorFile;
  draft?: EditorDraft;
};
const session = (root: Pick<Snapshot, "repoId">, file: EditorFile) => ({
  repoId: root.repoId,
  id: file.id,
});
export const editor = {
  detach: (root: EditorSession["root"], file: EditorFile, draft: EditorDraft) =>
    invoke<void>("detach_editor", {
      repoId: root.repoId,
      repository: root.path,
      file,
      draft,
    }),
  accept: () => invoke<void>("accept_editor"),
  openDiff: (
    repoId: string,
    fileId: string,
    generation: string,
    oid?: string,
    parent?: string | null,
  ) =>
    invoke<EditorFile>("open_working_file", {
      repoId,
      fileId,
      generation,
      oid,
      parent,
    }),
  open: (root: Snapshot, fileId: string | null) =>
    invoke<EditorFile | null>("open_working_file", {
      repoId: root.repoId,
      fileId,
      generation: root.generation,
    }),
  reload: (root: Pick<Snapshot, "repoId">, file: EditorFile) =>
    invoke<EditorFile>("reload_working_file", session(root, file)),
  save: (root: Pick<Snapshot, "repoId">, file: EditorFile, text: string) =>
    invoke<EditorFile>("save_working_file", {
      ...session(root, file),
      version: file.version,
      text,
    }),
  stage: (root: Pick<Snapshot, "repoId">, file: EditorFile) =>
    invoke<void>("stage_conflict", {
      ...session(root, file),
      version: file.version,
    }),
  listExternal: () =>
    invoke<{ id: string; name: string }[]>("list_external_editors"),
  external: (
    root: Pick<Snapshot, "repoId">,
    file: EditorFile,
    editorId?: string,
  ) => invoke<boolean>("external_editor", { ...session(root, file), editorId }),
  close: (root: Pick<Snapshot, "repoId">, file: EditorFile) =>
    invoke<void>("close_working_file", session(root, file)),
};
