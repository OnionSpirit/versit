import { Decoration, EditorView } from "@codemirror/view";
import { blocks } from "./blocks";

// Use the same boundaries as the accept buttons. As soon as a block is
// replaced or manually resolved it stops contributing decorations.
export function conflictHighlighting() {
  const marker = Decoration.line({ class: "conflict-marker" });
  const left = Decoration.line({ class: "conflict-left" });
  const right = Decoration.line({ class: "conflict-right" });
  const base = Decoration.line({ class: "conflict-base" });
  return EditorView.decorations.compute(["doc"], ({ doc }) => {
    const ranges = [];
    for (const block of blocks(doc.toString())) {
      let side = left;
      const start = doc.lineAt(block.from).number;
      const end = doc.lineAt(block.to - 1).number;
      for (let number = start; number <= end; number++) {
        const line = doc.line(number);
        const separator = /^(?:\|{7,}|={7,})(?: |$)/.test(line.text);
        if (separator) side = line.text.startsWith("|") ? base : right;
        ranges.push(
          (separator || number === start || number === end
            ? marker
            : side
          ).range(line.from),
        );
      }
    }
    return Decoration.set(ranges);
  });
}
