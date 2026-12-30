import { useEffect, useRef } from "react";
import { basicSetup } from "codemirror";
import { EditorState } from "@codemirror/state";
import { EditorView, runScopeHandlers } from "@codemirror/view";
import { physicalShortcut } from "../../shared/shortcut";
import { language } from "./language";
import { editorHighlighting } from "./highlighting";

export function SourcePreview({
  text,
  path,
  label,
}: {
  text: string;
  path: string;
  label: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  useEffect(() => {
    const instance = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: text,
        extensions: [
          basicSetup,
          language(path),
          editorHighlighting,
          EditorState.readOnly.of(true),
          EditorView.contentAttributes.of({
            "aria-label": label,
            tabindex: "0",
          }),
          EditorView.theme({
            "&": {
              height: "100%",
              background: "transparent",
              color: "var(--text)",
            },
            ".cm-scroller": { overflow: "auto", fontFamily: "var(--app-font)" },
            ".cm-gutters": {
              background: "var(--mantle)",
              color: "var(--muted)",
              borderColor: "var(--border)",
            },
            ".cm-activeLine,.cm-activeLineGutter": {
              background: "transparent",
            },
            ".cm-panels": { background: "var(--mantle)", color: "var(--text)" },
          }),
        ],
      }),
    });
    instance.contentDOM?.setAttribute("contenteditable", "false");
    view.current = instance;
    return () => {
      instance.destroy();
      view.current = null;
    };
  }, [text, path, label]);
  return (
    <div
      ref={host}
      className="conflict-source-buffer"
      onKeyDownCapture={(event) => {
        const instance = view.current;
        const shortcut = physicalShortcut(event.nativeEvent);
        if (!instance || !shortcut) return;
        event.stopPropagation();
        const scope =
          event.target instanceof Element && event.target.closest(".cm-search")
            ? "search-panel"
            : "editor";
        if (runScopeHandlers(instance, shortcut, scope)) event.preventDefault();
      }}
    />
  );
}
