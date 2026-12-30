import { physicalShortcut, shortcutKey } from "../../shared/shortcut";
import { ErrorNotice } from "../../shared/ErrorNotice";
import { repositoryName } from "../../repositoryView";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  X,
  ArrowLeft,
  Save,
  ExternalLink,
  GitCompare,
  PanelTopOpen,
  CheckCheck,
} from "lucide-react";
import { AppBrand } from "../../shared/AppBrand";
import {
  HeaderAction,
  HeaderActionLayout,
} from "../../shared/HeaderActionLayout";
import { WindowControls } from "../../WindowControls";
import { useAttachedDropdown } from "../../shared/useAttachedDropdown";
import { basicSetup } from "codemirror";
import { EditorState, Compartment } from "@codemirror/state";
import { EditorView, keymap, runScopeHandlers } from "@codemirror/view";
import { undo, redo } from "@codemirror/commands";
import { openSearchPanel } from "@codemirror/search";
import { editorHighlighting } from "./highlighting";
import { language } from "./language";
import { captureDraft, restoreDraft } from "./draft";
import { editor, type EditorFile, type EditorDraft } from "../../ipc/editor";
import { errorText, type Snapshot } from "../../ipc/repository";
import { conflictHighlighting } from "./conflictHighlighting";
import { blocks } from "./blocks";
import { ConflictPanel } from "./ConflictPanel";
import "./editor.css";

export function Editor({
  root,
  file,
  close,
  saved,
  workspace,
}: {
  root: Pick<Snapshot, "repoId" | "path" | "operation">;
  file: EditorFile;
  close: () => void | Promise<void>;
  saved: () => void;
  workspace?: {
    detached: boolean;
    detach: (base: EditorFile, draft: EditorDraft) => Promise<void>;
    draft?: EditorDraft;
    ready?: () => void;
    error?: string;
    resolver?: {
      sidebar: ReactNode;
      resolved: () => void | Promise<void>;
      onBusy?: (busy: boolean) => void;
      cancelRequest?: () => void;
    };
  };
}) {
  const [base, setBase] = useState(file);
  const [text, setText] = useState(workspace?.draft?.text ?? file.text);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [discard, setDiscard] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [disk, setDisk] = useState<EditorFile | null>(null);
  useEffect(() => {
    workspace?.resolver?.onBusy?.(busy);
  }, [busy, workspace?.resolver?.onBusy]);
  const header = useRef<HTMLElement>(null);
  const prompt = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    if (discard) {
      prompt.current?.showModal();
      prompt.current
        ?.querySelector<HTMLButtonElement>(".discard-edits")
        ?.focus();
    }
  }, [discard]);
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
          ".cm-content": {
            caretColor: "var(--text)",
            fontFamily: "var(--app-font)",
          },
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
    const extensions = [
      keymap.of([
        { key: "Ctrl-z", run: undo, preventDefault: true },
        { key: "Ctrl-y", run: redo, preventDefault: true },
        {
          key: "Mod-s",
          scope: "editor search-panel",
          run: () => {
            saveAction.current();
            return true;
          },
        },
      ]),
      basicSetup,
      language(file.path),
      editorHighlighting,
      file.conflict ? conflictHighlighting() : [],
      theme.of(style()),
      readOnly.current.of(EditorState.readOnly.of(!!file.readOnly)),
      EditorView.contentAttributes.of({ "aria-label": "File contents" }),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) {
          edits.current += 1;
          setText(update.state.doc.toString());
        }
      }),
    ];
    const instance = new EditorView({
      parent: host.current!,
      state: workspace?.draft
        ? restoreDraft(workspace.draft, extensions)
        : EditorState.create({ doc: file.text, extensions }),
    });
    view.current = instance;
    if (file.conflict && !workspace?.draft) {
      const first = blocks(file.text)[0];
      if (first)
        instance.dispatch({
          selection: { anchor: first.from },
          scrollIntoView: true,
        });
    }
    instance.focus();
    workspace?.ready?.();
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
    const request = () => closeAction.current();
    if (workspace?.resolver)
      window.addEventListener("conflict-select-file", request);
    return () => {
      window.removeEventListener("conflict-select-file", request);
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
      return false;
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
        return current.current.text === text;
      }
      return false;
    } catch (e) {
      if (live.current) {
        setError(errorText(e));
        setConflict((e as { code?: string })?.code === "staleFile");
      }
      return false;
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
            "The buffer or file changed while reloading. Review both versions before replacing the buffer.",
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
      !(base.canStage ?? !base.readOnly) ||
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
      if (live.current) {
        if (workspace?.resolver) await workspace.resolver.resolved();
        else close();
      }
    } catch (e) {
      if (live.current) {
        instance.dispatch({
          effects: readOnly.current.reconfigure(
            EditorState.readOnly.of(!!base.readOnly),
          ),
        });
        setError(errorText(e));
      }
    } finally {
      flight.current = false;
      if (live.current) setBusy(false);
    }
  }
  function dismissPrompt() {
    if (busy) return;
    prompt.current?.close();
    workspace?.resolver?.cancelRequest?.();
    setDiscard(false);
    view.current?.focus();
  }
  function requestClose() {
    if (flight.current) return;
    if (text !== base.text) setDiscard(true);
    else void leave();
  }
  closeAction.current = requestClose;
  async function leave(detach = false) {
    if (flight.current) return;
    if (!workspace) return close();
    flight.current = true;
    setBusy(true);
    view.current?.dispatch({
      effects: readOnly.current.reconfigure(EditorState.readOnly.of(true)),
    });
    try {
      if (detach)
        await workspace.detach(base, captureDraft(view.current!.state));
      else await close();
    } catch (e) {
      flight.current = false;
      if (live.current) {
        setError(errorText(e));
        setBusy(false);
        view.current?.dispatch({
          effects: readOnly.current.reconfigure(
            EditorState.readOnly.of(!!base.readOnly),
          ),
        });
      }
    }
  }
  const actions = workspace ? (
    <>
      <HeaderAction
        label={
          workspace.resolver
            ? "Close resolver"
            : workspace.detached
              ? "Close editor"
              : "Back to Diff"
        }
        aria-label={
          workspace.resolver
            ? "Close resolver"
            : workspace.detached
              ? "Close editor"
              : "Back to Diff"
        }
        disabled={busy}
        onClick={requestClose}
      >
        <ArrowLeft size={17} />
      </HeaderAction>
      <HeaderAction
        label="Compare with disk"
        disabled={busy}
        onClick={() => void reload(true)}
      >
        <GitCompare size={17} />
      </HeaderAction>
      <ExternalEditors
        disabled={busy}
        launch={async (id) => {
          if (flight.current) return;
          flight.current = true;
          setBusy(true);
          try {
            await editor.external(root, base, id);
          } catch (e) {
            if (live.current) setError(errorText(e));
          } finally {
            flight.current = false;
            if (live.current) setBusy(false);
          }
        }}
      />
      <HeaderAction
        label="Save"
        className="editor-save"
        disabled={busy || !!base.readOnly || text === base.text || conflict}
        onClick={() => void save()}
      >
        <Save
          size={17}
          style={{
            color: text === base.text ? "var(--muted)" : "var(--yellow)",
          }}
        />
      </HeaderAction>
      {workspace.resolver && base.conflict && (
        <HeaderAction
          label="Mark as resolved"
          className="stage-conflict"
          disabled={
            busy ||
            !(base.canStage ?? !base.readOnly) ||
            text !== base.text ||
            conflict ||
            /^(?:<{7,}|>{7,}|={7,}|\|{7,})/m.test(text)
          }
          onClick={() => void stage()}
        >
          <CheckCheck size={17} />
        </HeaderAction>
      )}
      {!workspace.detached && !workspace.resolver && (
        <HeaderAction
          label="Detach editor"
          disabled={busy}
          onClick={() => void leave(true)}
        >
          <PanelTopOpen size={17} />
        </HeaderAction>
      )}
    </>
  ) : (
    <div className="editor-toolbar">
      <button onClick={() => view.current && openSearchPanel(view.current)}>
        Find
      </button>
      <button disabled={busy} onClick={() => void reload(true)}>
        Compare with disk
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
        Open in external editor…
      </button>
      <button
        className="primary editor-save"
        disabled={busy || !!base.readOnly || text === base.text || conflict}
        onClick={() => void save()}
      >
        Save
      </button>
      {base.conflict && (
        <button
          className="stage-conflict"
          disabled={
            busy ||
            !(base.canStage ?? !base.readOnly) ||
            text !== base.text ||
            conflict ||
            /^(?:<{7,}|>{7,}|={7,}|\|{7,})/m.test(text)
          }
          onClick={() => void stage()}
        >
          Mark as resolved
        </button>
      )}
    </div>
  );
  const buffer = (
    <div
      ref={host}
      className="editor-buffer"
      onKeyDownCapture={(event) => {
        const instance = view.current;
        const shortcut = physicalShortcut(event.nativeEvent);
        if (!instance || !shortcut || !(event.target instanceof Element))
          return;
        const scope = event.target.closest(".cm-search")
          ? "search-panel"
          : instance.contentDOM.contains(event.target)
            ? "editor"
            : null;
        if (!scope) return;
        // Don't let the original character trigger a different binding.
        event.stopPropagation();
        if (runScopeHandlers(instance, shortcut, scope)) event.preventDefault();
      }}
    />
  );
  const body = (
    <>
      <p className="editor-target">
        {repositoryName(root.path)} ·{" "}
        {base.readOnly ? "Read only" : base.bom ? "UTF-8 BOM" : "UTF-8"} ·{" "}
        {base.eol}
      </p>
      {workspace?.error && <ErrorNotice message={workspace.error} />}
      {base.readOnly && <p role="status">{base.readOnly}</p>}
      {error && !discard && (
        <ErrorNotice message={error} onDismiss={() => setError("")} />
      )}
      {conflict && (
        <p className="editor-conflict">
          The file on disk changed. Your buffer is preserved in this window.
          Compare versions or reload the file.
        </p>
      )}
      {discard && (
        <dialog
          ref={prompt}
          onCancel={(event) => {
            event.preventDefault();
            event.stopPropagation();
            dismissPrompt();
          }}
          className="editor-discard"
          role="alertdialog"
          aria-label="Unsaved changes"
        >
          <button
            className="dismiss-prompt"
            aria-label="Close prompt"
            disabled={busy}
            onClick={dismissPrompt}
          >
            <X size={16} />
          </button>
          <p>There are unsaved changes.</p>
          {error && (
            <ErrorNotice message={error} onDismiss={() => setError("")} />
          )}
          <div>
            <button
              disabled={busy || !!base.readOnly || conflict}
              onClick={() => {
                void save().then((success) => {
                  if (success) void leave();
                });
              }}
            >
              Save
            </button>
            <button
              className="primary discard-edits"
              disabled={busy}
              onClick={() => void leave()}
            >
              Discard
            </button>
          </div>
        </dialog>
      )}
      {base.conflict && (
        <ConflictPanel
          sides={base.conflict}
          path={base.path}
          result={buffer}
          reveal={(block) => {
            view.current?.dispatch({
              selection: { anchor: block.from },
              scrollIntoView: true,
            });
            view.current?.focus();
          }}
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
      {!base.conflict && buffer}
      {disk && (
        <section className="editor-disk">
          <h3>Version on disk</h3>
          <p>
            The buffer above contains your edits. Reloading will replace it with
            the contents on disk.
          </p>
          <pre tabIndex={0}>{disk.text}</pre>
          <button disabled={busy} onClick={() => void reload(false)}>
            Reload and replace buffer
          </button>
          <button onClick={() => setDisk(null)}>Hide comparison</button>
        </section>
      )}
    </>
  );
  return workspace ? (
    <HeaderActionLayout headerRef={header}>
      <section
        className="diff-window editor-workspace"
        onKeyDownCapture={(event) => {
          if (
            (event.ctrlKey || event.metaKey) &&
            !event.altKey &&
            !event.shiftKey &&
            shortcutKey(event.nativeEvent) === "s"
          ) {
            event.preventDefault();
            event.stopPropagation();
            saveAction.current();
          }
        }}
      >
        <header
          ref={header}
          className="live-header"
          data-tauri-drag-region="deep"
        >
          <AppBrand />
          <strong data-header-reserve="160" data-hint={base.path}>
            {base.path}
            {text !== base.text ? " •" : ""}
          </strong>
          {actions}
          <WindowControls />
        </header>
        <div className="window-workspace file-editor editor-workspace-content">
          {workspace.resolver ? (
            <div className="conflict-editor-layout">
              {workspace.resolver.sidebar}
              <div className="conflict-editor-main">{body}</div>
            </div>
          ) : (
            body
          )}
        </div>
      </section>
    </HeaderActionLayout>
  ) : (
    <dialog
      ref={dialog}
      className="file-editor"
      aria-label="File editor"
      onCancel={(event) => {
        event.preventDefault();
        requestClose();
      }}
    >
      <div className="editor-heading">
        <h2>
          {base.path}
          {text !== base.text ? " •" : ""}
        </h2>
        <button disabled={busy} onClick={requestClose}>
          Close
        </button>
      </div>
      {actions}
      {body}
    </dialog>
  );
}

function ExternalEditors({
  disabled,
  launch,
}: {
  disabled: boolean;
  launch: (id?: string) => Promise<void>;
}) {
  const trigger = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<{ id: string; name: string }[]>();
  const [error, setError] = useState("");
  useAttachedDropdown(open, trigger, panel, "right");
  useEffect(() => {
    if (!open) return;
    let live = true;
    void editor.listExternal().then(
      (value) => {
        if (live) setItems(value);
      },
      (problem) => {
        if (live) setError(errorText(problem));
      },
    );
    return () => {
      live = false;
    };
  }, [open]);
  useLayoutEffect(() => {
    if (open) {
      panel.current?.showPopover?.();
      panel.current?.focus();
    }
  }, [open]);
  function choose(id?: string) {
    panel.current?.hidePopover?.();
    setOpen(false);
    void launch(id);
  }
  return (
    <>
      <div
        ref={trigger}
        className="editor-external-trigger"
        data-open={open || undefined}
      >
        <HeaderAction
          label="External editor"
          aria-label="Open in external editor…"
          hint="Open in external editor…"
          className="attached-trigger"
          attached={open}
          chevron
          aria-expanded={open}
          aria-haspopup="dialog"
          disabled={disabled}
          onClick={() => {
            setError("");
            setItems(undefined);
            setOpen(!open);
          }}
        >
          <ExternalLink size={17} />
        </HeaderAction>
      </div>
      {open && (
        <div
          ref={panel}
          popover={
            typeof HTMLElement.prototype.showPopover === "function"
              ? "auto"
              : undefined
          }
          className="attached-dropdown editor-external-menu"
          role="dialog"
          tabIndex={-1}
          aria-label="External editors"
          onToggle={(event) => {
            if ((event.nativeEvent as ToggleEvent).newState === "closed")
              setOpen(false);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              panel.current?.hidePopover?.();
              setOpen(false);
              trigger.current?.querySelector("button")?.focus();
            }
          }}
        >
          <span className="attached-join" aria-hidden="true" />
          <div className="editor-external-items">
            {error && <p role="status">{error}</p>}
            {!items && !error && <p role="status">Loading editors…</p>}
            {items?.map((item) => (
              <button key={item.id} onClick={() => choose(item.id)}>
                {item.name}
              </button>
            ))}
            {items?.length === 0 && !error && <p>No registered text editors</p>}
            <button onClick={() => choose()}>Choose executable…</button>
          </div>
        </div>
      )}
    </>
  );
}
