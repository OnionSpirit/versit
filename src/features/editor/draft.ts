import { historyField } from "@codemirror/commands";
import { EditorState, type Extension } from "@codemirror/state";
import type { EditorDraft } from "../../ipc/editor";

const fields = { history: historyField };

export function captureDraft(state: EditorState): EditorDraft {
  const { doc, selection, history } = state.toJSON(fields);
  return { text: doc, history: JSON.stringify({ selection, history }) };
}

export function restoreDraft(draft: EditorDraft, extensions: Extension) {
  return EditorState.fromJSON(
    { ...JSON.parse(draft.history), doc: draft.text },
    { extensions },
    fields,
  );
}
