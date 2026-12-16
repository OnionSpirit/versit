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
  bom: boolean;
  eol: string;
};
const session = (root: Snapshot, file: EditorFile) => ({
  repoId: root.repoId,
  id: file.id,
});
export const editor = {
  open: (root: Snapshot, fileId: string | null) =>
    invoke<EditorFile | null>("open_working_file", {
      repoId: root.repoId,
      fileId,
      generation: root.generation,
    }),
  reload: (root: Snapshot, file: EditorFile) =>
    invoke<EditorFile>("reload_working_file", session(root, file)),
  save: (root: Snapshot, file: EditorFile, text: string) =>
    invoke<EditorFile>("save_working_file", {
      ...session(root, file),
      version: file.version,
      text,
    }),
  stage: (root: Snapshot, file: EditorFile) =>
    invoke<void>("stage_conflict", {
      ...session(root, file),
      version: file.version,
    }),
  external: (root: Snapshot, file: EditorFile) =>
    invoke<boolean>("external_editor", session(root, file)),
  close: (root: Snapshot, file: EditorFile) =>
    invoke<void>("close_working_file", session(root, file)),
};
