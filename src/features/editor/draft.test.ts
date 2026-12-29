import { expect, it } from "vitest";
import { EditorState, type Transaction } from "@codemirror/state";
import { history, isolateHistory, undo, redo } from "@codemirror/commands";
import { captureDraft, restoreDraft } from "./draft";

it("moves the selection and both history stacks even with a clean buffer", () => {
  const view = {
    state: EditorState.create({ doc: "old", extensions: history() }),
    dispatch(tr: Transaction) {
      view.state = tr.state;
    },
  };
  const transfer = () => {
    const draft = JSON.parse(JSON.stringify(captureDraft(view.state)));
    view.state = restoreDraft(draft, [history()]);
  };
  for (const word of ["one", "two"]) {
    view.state = view.state.update({
      annotations: isolateHistory.of("full"),
      changes: { from: 0, to: 3, insert: word },
      selection: { anchor: 1, head: 3 },
    }).state;
  }
  expect(undo(view)).toBe(true);
  transfer();
  expect(view.state.doc.toString()).toBe("one");
  expect(view.state.selection.main.anchor).toBe(1);
  expect(view.state.selection.main.head).toBe(3);
  expect(undo(view)).toBe(true);
  expect(view.state.doc.toString()).toBe("old");
  transfer();
  expect(redo(view)).toBe(true);
  expect(redo(view)).toBe(true);
  expect(view.state.doc.toString()).toBe("two");
});
