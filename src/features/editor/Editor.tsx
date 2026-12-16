import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, useState } from "react";
import { basicSetup } from "codemirror";
import { EditorState, Compartment } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { undo, redo } from "@codemirror/commands";
import { openSearchPanel } from "@codemirror/search";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags } from "@lezer/highlight";
import { rust } from "@codemirror/lang-rust";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { editor, type EditorFile } from "../../ipc/editor";
import { errorText, type Snapshot } from "../../ipc/repository";
import { ConflictPanel } from "./ConflictPanel";
import "./editor.css";
function language(path: string) {
  const ext = path.split(".").pop()?.toLowerCase();
  if (ext === "rs") return rust();
  if (["js", "jsx", "ts", "tsx"].includes(ext ?? ""))
    return javascript({
      typescript: ext === "ts" || ext === "tsx",
      jsx: ext === "jsx" || ext === "tsx",
    });
  if (ext === "json") return json();
  if (ext === "md" || ext === "markdown") return markdown();
  return [];
}
const colors = syntaxHighlighting(
  HighlightStyle.define([
    { tag: [tags.keyword, tags.modifier], color: "var(--mauve)" },
    { tag: tags.string, color: "var(--green)" },
    { tag: [tags.number, tags.bool], color: "var(--peach)" },
    { tag: tags.comment, color: "var(--muted)", fontStyle: "italic" },
    {
      tag: [tags.function(tags.variableName), tags.typeName],
      color: "var(--blue)",
    },
  ]),
);
export function Editor({
  root,
  file,
  close,
  saved,
}: {
  root: Snapshot;
  file: EditorFile;
  close: () => void;
  saved: () => void;
}) {
  const [base, setBase] = useState(file);
  const [text, setText] = useState(file.text);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [discard, setDiscard] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [disk, setDisk] = useState<EditorFile | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const live = useRef(true);
  const flight = useRef(false);
  const edits = useRef(0);
  const readOnly = useRef(new Compartment());
  const closeAction = useRef(() => {});
  const current = useRef({ base, text, busy, conflict });
  current.current = { base, text, busy, conflict };
  const saveAction = useRef(() => {});
  useEffect(() => {
    live.current = true;
    const theme = new Compartment();
    const style = () =>
      EditorView.theme(
        {
          "&": {
            height: "100%",
            backgroundColor: "var(--base)",
            color: "var(--text)",
          },
          ".cm-content": { caretColor: "var(--text)", fontFamily: "monospace" },
          ".cm-scroller": { overflow: "auto" },
          ".cm-gutters": {
            backgroundColor: "var(--mantle)",
            color: "var(--muted)",
            borderColor: "var(--border)",
          },
          ".cm-activeLine,.cm-activeLineGutter": {
            backgroundColor: "var(--mantle)",
          },
          "&.cm-focused .cm-selectionBackground,.cm-selectionBackground,::selection":
            { backgroundColor: "var(--surface)" },
          ".cm-cursor": { borderLeftColor: "var(--text)" },
          ".cm-panels": {
            backgroundColor: "var(--mantle)",
            color: "var(--text)",
          },
        },
        { dark: document.documentElement.dataset.theme === "dark" },
      );
    const instance = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: file.text,
        extensions: [
          basicSetup,
          language(file.path),
          colors,
          theme.of(style()),
          readOnly.current.of(EditorState.readOnly.of(!!file.readOnly)),
          EditorView.contentAttributes.of({ "aria-label": "Текст файла" }),
          keymap.of([
            {
              key: "Mod-s",
              run: () => {
                saveAction.current();
                return true;
              },
            },
          ]),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              edits.current += 1;
              setText(update.state.doc.toString());
            }
          }),
        ],
      }),
    });
    view.current = instance;
    const observer = new MutationObserver(() =>
      instance.dispatch({ effects: theme.reconfigure(style()) }),
    );
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    dialog.current?.showModal();
    return () => {
      live.current = false;
      observer.disconnect();
      instance.destroy();
      view.current = null;
    };
  }, []);
  useEffect(() => {
    if (!isTauri()) return;
    const subscription = listen("close-editor-requested", () =>
      closeAction.current(),
    );
    return () => {
      void subscription.then((dispose) => dispose());
    };
  }, []);
  function replace(next: EditorFile) {
    setBase(next);
    view.current?.dispatch({
      effects: readOnly.current.reconfigure(
        EditorState.readOnly.of(!!next.readOnly),
      ),
    });
    setText(next.text);
    setConflict(false);
    setDisk(null);
    setError("");
    view.current?.dispatch({
      changes: {
        from: 0,
        to: view.current.state.doc.length,
        insert: next.text,
      },
    });
  }
  async function save() {
    const { base, text, conflict } = current.current;
    if (flight.current || conflict || base.readOnly || text === base.text)
      return;
    flight.current = true;
    setBusy(true);
    setError("");
    try {
      const next = await editor.save(root, base, text);
      if (live.current) {
        setBase(next);
        setConflict(false);
        setDisk(null);
        saved();
      }
    } catch (e) {
      if (live.current) {
        setError(errorText(e));
        setConflict((e as { code?: string })?.code === "staleFile");
      }
    } finally {
      flight.current = false;
      if (live.current) setBusy(false);
    }
  }
  saveAction.current = () => {
    void save();
  };
  async function reload(compare: boolean) {
    if (flight.current) return;
    const started = edits.current;
    const expected = disk?.version;
    flight.current = true;
    setBusy(true);
    setError("");
    try {
      const next = await editor.reload(root, base);
      if (live.current) {
        if (compare) setDisk(next);
        else if (edits.current !== started || next.version !== expected) {
          setDisk(next);
          setError(
            "Во время перечитывания буфер или файл изменился. Проверьте версии перед заменой.",
          );
        } else replace(next);
      }
    } catch (e) {
      if (live.current) setError(errorText(e));
    } finally {
      flight.current = false;
      if (live.current) setBusy(false);
    }
  }
  async function stage() {
    const instance = view.current;
    if (
      !instance ||
      flight.current ||
      base.readOnly ||
      conflict ||
      instance.state.doc.toString() !== base.text
    )
      return;
    flight.current = true;
    setBusy(true);
    setError("");
    instance.dispatch({
      effects: readOnly.current.reconfigure(EditorState.readOnly.of(true)),
    });
    try {
      await editor.stage(root, base);
      if (live.current) close();
    } catch (e) {
      if (live.current) {
        instance.dispatch({
          effects: readOnly.current.reconfigure(EditorState.readOnly.of(false)),
        });
        setError(errorText(e));
      }
    } finally {
      flight.current = false;
      if (live.current) setBusy(false);
    }
  }
  function requestClose() {
    if (flight.current) return;
    if (text !== base.text) setDiscard(true);
    else close();
  }
  closeAction.current = requestClose;
  return (
    <dialog
      ref={dialog}
      className="file-editor"
      aria-label="Редактор файла"
      onCancel={(e) => {
        e.preventDefault();
        requestClose();
      }}
    >
      <div className="editor-heading">
        <h2>
          {base.path}
          {text !== base.text ? " •" : ""}
        </h2>
        <button disabled={busy} onClick={requestClose}>
          Закрыть
        </button>
      </div>
      <p className="editor-target">
        {root.path} ·{" "}
        {base.readOnly ? "Только чтение" : base.bom ? "UTF-8 BOM" : "UTF-8"} ·{" "}
        {base.eol}
      </p>
      <div className="editor-toolbar">
        <button onClick={() => view.current && openSearchPanel(view.current)}>
          Поиск
        </button>
        <button
          disabled={busy || !!base.readOnly}
          onClick={() => view.current && undo(view.current)}
        >
          Отменить правку
        </button>
        <button
          disabled={busy || !!base.readOnly}
          onClick={() => view.current && redo(view.current)}
        >
          Повторить правку
        </button>
        <button disabled={busy} onClick={() => void reload(true)}>
          Сравнить с диском
        </button>
        <button
          disabled={busy}
          onClick={async () => {
            if (flight.current) return;
            flight.current = true;
            setBusy(true);
            setError("");
            try {
              await editor.external(root, base);
            } catch (e) {
              if (live.current) setError(errorText(e));
            } finally {
              flight.current = false;
              if (live.current) setBusy(false);
            }
          }}
        >
          Во внешнем редакторе…
        </button>
        <button
          className="primary editor-save"
          disabled={busy || !!base.readOnly || text === base.text || conflict}
          onClick={() => void save()}
        >
          Сохранить
        </button>
        {base.conflict && (
          <button
            className="stage-conflict"
            disabled={
              busy ||
              !!base.readOnly ||
              text !== base.text ||
              conflict ||
              /^(?:<{7,}|>{7,}|={7,}|\|{7,})/m.test(text)
            }
            onClick={() => void stage()}
          >
            Отметить решённым
          </button>
        )}
      </div>
      {base.readOnly && <p role="status">{base.readOnly}</p>}
      {error && <p role="alert">{error}</p>}
      {conflict && (
        <p className="editor-conflict">
          Файл на диске изменился. Ваш буфер сохранён в окне. Сравните версии
          или перечитайте файл.
        </p>
      )}
      {discard && (
        <div className="editor-discard">
          <p>Закрыть без сохранения правок?</p>
          <button disabled={busy} onClick={close}>
            Не сохранять и закрыть
          </button>
          <button onClick={() => setDiscard(false)}>
            Продолжить редактирование
          </button>
        </div>
      )}
      {base.conflict && (
        <ConflictPanel
          sides={base.conflict}
          state={root.operation}
          text={text}
          disabled={busy || !!base.readOnly}
          accept={(block, insert) => {
            const instance = view.current;
            if (
              !instance ||
              flight.current ||
              instance.state.doc.toString() !== text
            )
              return;
            instance.dispatch({
              changes: { from: block.from, to: block.to, insert },
              selection: { anchor: block.from },
              scrollIntoView: true,
            });
            instance.focus();
          }}
        />
      )}
      <div ref={host} className="editor-buffer" />
      {disk && (
        <section className="editor-disk">
          <h3>Версия на диске</h3>
          <p>
            Буфер выше содержит ваши правки. Перечитывание заменит его
            содержимым с диска.
          </p>
          <pre tabIndex={0}>{disk.text}</pre>
          <button disabled={busy} onClick={() => void reload(false)}>
            Перечитать и заменить буфер
          </button>
          <button onClick={() => setDisk(null)}>Скрыть сравнение</button>
        </section>
      )}
    </dialog>
  );
}
