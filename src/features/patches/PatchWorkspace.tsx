import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Download,
  Eye,
  FileDiff,
  FilePlus2,
  FolderOpen,
  Save,
  Trash2,
  Upload,
  X,
  ChevronDown,
} from "lucide-react";
import { errorText, type Project, type Snapshot } from "../../ipc/repository";
import {
  patches,
  type PatchEntry,
  type PatchPreview,
  type PatchSource,
} from "../../ipc/patches";
import { repositoryName } from "../../repositoryView";
import { ErrorNotice, OperationNotice } from "../../shared/ErrorNotice";
import { RepositoryLabel, ScrollingLabel } from "../../shared/ScrollingLabel";
import { useAttachedDropdown } from "../../shared/useAttachedDropdown";
import { shortcutKey } from "../../shared/shortcut";
import { PatchViewer } from "../PatchViewer";
import "./patches.css";

const limit = 2 * 1024 * 1024;
type Confirmation =
  | {
      kind: "apply";
      preview: PatchPreview;
      root: Snapshot;
      patch: string;
      reverse: boolean;
    }
  | { kind: "delete"; entry: PatchEntry }
  | {
      kind: "replace";
      draft: { id: string | null; name: string; patch: string };
    };
export function PatchWorkspace({
  project,
  refresh,
}: {
  project: Project;
  refresh: () => Promise<void>;
}) {
  const [repoId, setRepoId] = useState(project.roots[0]?.repoId ?? "");
  const root =
    project.roots.find((r) => r.repoId === repoId) ?? project.roots[0];
  const [entries, setEntries] = useState<PatchEntry[]>([]);
  const [id, setId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [patch, setPatch] = useState("");
  const [saved, setSaved] = useState("");
  const [source, setSource] = useState<PatchSource>("workingTree");
  const [reverse, setReverse] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [checked, setChecked] = useState<{
    scope: string;
    patch: string;
    reverse: boolean;
    preview: PatchPreview;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const flight = useRef(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const scope = root
    ? JSON.stringify([root.repoId, root.generation, root.head, root.branch])
    : "";
  const current = useRef(scope);
  current.current = scope;
  const dirty = JSON.stringify([name, patch]) !== saved && !!(name || patch);
  const preview =
    checked?.scope === scope &&
    checked.patch === patch &&
    checked.reverse === reverse
      ? checked.preview
      : null;
  useEffect(() => {
    let live = true;
    if (!root) return;
    void patches
      .list(root)
      .then((list) => {
        if (live) setEntries(list);
      })
      .catch((e) => {
        if (live) setError(errorText(e));
      });
    return () => {
      live = false;
    };
  }, [root?.repoId]);
  useLayoutEffect(() => {
    if (confirmation) dialog.current?.showModal();
    else dialog.current?.close();
  }, [confirmation]);
  async function perform(task: () => Promise<void>) {
    if (flight.current) return;
    flight.current = true;
    setBusy(true);
    setError("");
    try {
      await task();
    } catch (e) {
      setError(errorText(e));
    } finally {
      flight.current = false;
      setBusy(false);
    }
  }
  function replace(next: { id: string | null; name: string; patch: string }) {
    setId(next.id);
    setName(next.name);
    setPatch(next.patch);
    setSaved(next.id ? JSON.stringify([next.name, next.patch]) : "");
    setChecked(null);
    setShowPreview(false);
    setConfirmation(null);
  }
  function openDraft(next: { id: string | null; name: string; patch: string }) {
    if (dirty) setConfirmation({ kind: "replace", draft: next });
    else replace(next);
  }
  async function save() {
    if (!root || !name.trim() || !patch) return;
    await perform(async () => {
      const result = await patches.save(root, name, patch, id);
      setId(result.id);
      setName(result.name);
      setSaved(JSON.stringify([result.name, result.patch]));
      setEntries(await patches.list(root));
      setNotice("Patch saved");
    });
  }
  function select(entry: PatchEntry) {
    if (!root) return;
    void perform(async () => {
      const result = await patches.read(root, entry.id);
      openDraft(result);
    });
  }
  function create() {
    if (!root) return;
    const start = scope;
    void perform(async () => {
      const result = await patches.create(root, source);
      if (start === current.current)
        openDraft({
          id: null,
          name: repositoryName(root.path) + " changes",
          patch: result,
        });
    });
  }
  function inspect() {
    if (!root || !patch) return;
    const start = scope;
    void perform(async () => {
      const result = await patches.preview(root, patch, reverse);
      if (start === current.current) {
        setChecked({ scope: start, patch, reverse, preview: result });
        setShowPreview(true);
      }
    });
  }
  async function importFile(file: File | undefined) {
    if (!file) return;
    if (file.size > limit) {
      setError("Patch exceeds the 2 MiB limit.");
      return;
    }
    await perform(async () => {
      const bytes = await file.arrayBuffer();
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      openDraft({
        id: null,
        name: file.name.replace(/\.(patch|diff)$/i, ""),
        patch: text,
      });
    });
  }
  function exportPatch() {
    if (!root || !patch) return;
    void perform(async () => {
      if (await patches.export(root, name.trim() || "changes", patch))
        setNotice("Patch exported");
    });
  }
  function confirm() {
    const chosen = confirmation;
    if (!chosen || !root) return;
    if (chosen.kind === "replace") {
      replace(chosen.draft);
      return;
    }
    void perform(async () => {
      if (chosen.kind === "delete") {
        await patches.delete(root, chosen.entry.id);
        setEntries(await patches.list(root));
        if (id === chosen.entry.id) replace({ id: null, name: "", patch: "" });
        setNotice("Patch deleted");
      } else {
        if (
          current.current !==
          JSON.stringify([
            chosen.root.repoId,
            chosen.root.generation,
            chosen.root.head,
            chosen.root.branch,
          ])
        )
          throw new Error("Repository changed. Preview this patch again.");
        await patches.apply(
          chosen.root,
          chosen.patch,
          chosen.reverse,
          chosen.preview.token,
        );
        setChecked(null);
        await refresh();
        setNotice("Patch applied to the working tree");
      }
      setConfirmation(null);
    });
  }
  const selected = entries.find((e) => e.id === id);
  return (
    <section
      className="patch-workspace"
      aria-label="Patch"
      onKeyDown={(e) => {
        if (
          (e.ctrlKey || e.metaKey) &&
          !e.altKey &&
          shortcutKey(e.nativeEvent) === "s"
        ) {
          e.preventDefault();
          if (!busy) void save();
        }
      }}
    >
      <header className="patch-workspace-header">
        <h2>
          <FileDiff size={18} />
          Patch
        </h2>
        {root && (
          <RepositoryPicker
            roots={project.roots}
            root={root}
            disabled={busy}
            select={setRepoId}
          />
        )}
        <span className="patch-experiment">Experimental</span>
      </header>
      {error && <ErrorNotice message={error} onDismiss={() => setError("")} />}
      {notice && (
        <OperationNotice message={notice} onDismiss={() => setNotice("")} />
      )}
      {!root ? (
        <p>No tracked repositories.</p>
      ) : (
        <div className="patch-layout">
          <aside className="patch-library" aria-label="Saved patches">
            <header>
              <span>Saved patches</span>
              <button
                aria-label="New patch"
                data-hint="New patch"
                disabled={busy}
                onClick={() => openDraft({ id: null, name: "", patch: "" })}
              >
                <FilePlus2 size={17} />
              </button>
              <button
                aria-label="Import patch"
                data-hint="Import patch"
                disabled={busy}
                onClick={() => input.current?.click()}
              >
                <FolderOpen size={17} />
              </button>
            </header>
            <input
              hidden
              ref={input}
              type="file"
              accept=".patch,.diff,text/plain"
              aria-label="Import patch file"
              onChange={(e) => {
                void importFile(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            <div className="patch-library-list" data-scroll-list="">
              {entries.length ? (
                entries.map((entry) => (
                  <button
                    key={entry.id}
                    disabled={busy}
                    aria-pressed={id === entry.id}
                    onClick={() => select(entry)}
                  >
                    <FileDiff size={15} />
                    <ScrollingLabel>{entry.name}</ScrollingLabel>
                    <small>
                      {Math.max(1, Math.ceil(entry.bytes / 1024))} KB
                    </small>
                  </button>
                ))
              ) : (
                <p>No saved patches</p>
              )}
            </div>
            <footer>
              <div
                className="patch-source"
                role="group"
                aria-label="Patch source"
              >
                <button
                  disabled={busy}
                  aria-pressed={source === "workingTree"}
                  onClick={() => setSource("workingTree")}
                  data-hint="Capture staged and unstaged tracked changes"
                >
                  Working tree
                </button>
                <button
                  disabled={busy}
                  aria-pressed={source === "staged"}
                  onClick={() => setSource("staged")}
                >
                  Staged
                </button>
              </div>
              <button disabled={busy} onClick={create}>
                <FilePlus2 size={16} />
                Create patch
              </button>
              <small>New files must be staged first.</small>
            </footer>
          </aside>
          <section className="patch-draft" aria-label="Patch editor">
            <header>
              <input
                aria-label="Patch name"
                placeholder="Patch name"
                maxLength={160}
                value={name}
                disabled={busy}
                onChange={(e) => setName(e.target.value)}
              />
              <button
                aria-label="Save patch"
                data-hint="Save patch (Ctrl+S)"
                className={dirty ? "patch-save-dirty" : ""}
                disabled={busy || !name.trim() || !patch}
                onClick={() => void save()}
              >
                <Save size={17} />
              </button>
              <button
                aria-label="Export patch"
                data-hint="Export patch"
                disabled={busy || !patch}
                onClick={exportPatch}
              >
                <Download size={17} />
              </button>
              <button
                aria-label="Delete patch"
                data-hint="Delete patch"
                disabled={busy || !selected}
                onClick={() =>
                  selected &&
                  setConfirmation({ kind: "delete", entry: selected })
                }
              >
                <Trash2 size={17} />
              </button>
            </header>
            <div className="patch-draft-controls">
              <button
                aria-pressed={!showPreview}
                onClick={() => setShowPreview(false)}
              >
                Text
              </button>
              <button
                aria-pressed={showPreview}
                disabled={!patch}
                onClick={() => setShowPreview(true)}
              >
                Preview
              </button>
              <span />
              <label>
                <input
                  type="checkbox"
                  checked={reverse}
                  disabled={busy}
                  onChange={(e) => setReverse(e.target.checked)}
                />
                Reverse
              </label>
            </div>
            <div className="patch-content">
              {showPreview ? (
                <PatchViewer
                  patch={patch}
                  path={name || "Patch"}
                  left="Before"
                  right="After"
                  message={null}
                />
              ) : (
                <textarea
                  aria-label="Patch text"
                  spellCheck={false}
                  value={patch}
                  readOnly={busy}
                  placeholder="Paste a unified diff, import a .patch file or create one from this repository."
                  onChange={(e) => {
                    if (
                      new TextEncoder().encode(e.target.value).length > limit
                    ) {
                      setError("Patch exceeds the 2 MiB limit.");
                      return;
                    }
                    setPatch(e.target.value);
                  }}
                />
              )}
            </div>
            <footer>
              {preview ? (
                <span>
                  {preview.paths.length} files · +{preview.additions} −
                  {preview.deletions}
                </span>
              ) : (
                <span>
                  Apply changes to the working tree. The index is preserved.
                </span>
              )}
              <button disabled={busy || !patch} onClick={inspect}>
                <Eye size={16} />
                Check patch
              </button>
              <button
                className="primary"
                disabled={busy || !preview}
                onClick={() =>
                  preview &&
                  setConfirmation({
                    kind: "apply",
                    preview,
                    root,
                    patch,
                    reverse,
                  })
                }
              >
                <Upload size={16} />
                Apply
              </button>
            </footer>
          </section>
        </div>
      )}
      <dialog
        ref={dialog}
        className="patch-confirmation"
        aria-label={
          confirmation?.kind === "apply"
            ? "Apply patch"
            : confirmation?.kind === "delete"
              ? "Delete patch"
              : "Unsaved patch"
        }
        onCancel={(e) => {
          e.preventDefault();
          if (!busy) setConfirmation(null);
        }}
      >
        <header>
          <h2>
            {confirmation?.kind === "apply"
              ? "Apply patch"
              : confirmation?.kind === "delete"
                ? "Delete patch"
                : "Unsaved patch"}
          </h2>
          <button
            aria-label="Close confirmation"
            disabled={busy}
            onClick={() => setConfirmation(null)}
          >
            <X size={17} />
          </button>
        </header>
        {confirmation?.kind === "apply" ? (
          <>
            <div className="patch-target">
              <RepositoryLabel
                name={repositoryName(confirmation.root.path)}
                branch={confirmation.root.branch}
              />
            </div>
            <p>
              {confirmation.reverse
                ? "Reverse this patch in the working tree?"
                : "Apply this patch to the working tree?"}
            </p>
            <ul>
              {confirmation.preview.paths.map((path) => (
                <li key={path}>{path}</li>
              ))}
            </ul>
          </>
        ) : (
          <p>
            {confirmation?.kind === "delete"
              ? `Delete “${confirmation.entry.name}” from the patch library?`
              : "Discard unsaved patch changes?"}
          </p>
        )}
        <footer>
          <button disabled={busy} onClick={() => setConfirmation(null)}>
            Cancel
          </button>
          <button disabled={busy} className="primary" onClick={confirm}>
            {confirmation?.kind === "apply"
              ? "Apply"
              : confirmation?.kind === "delete"
                ? "Delete"
                : "Discard"}
          </button>
        </footer>
      </dialog>
    </section>
  );
}
function RepositoryPicker({
  roots,
  root,
  select,
  disabled,
}: {
  roots: Snapshot[];
  root: Snapshot;
  select: (id: string) => void;
  disabled: boolean;
}) {
  const trigger = useRef<HTMLButtonElement>(null),
    panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useAttachedDropdown(open, trigger, panel, "left");
  useLayoutEffect(() => {
    if (!open) return;
    panel.current?.showPopover?.();
    panel.current
      ?.querySelector<HTMLButtonElement>('[aria-checked="true"]')
      ?.focus();
    const outside = (e: PointerEvent) => {
      if (
        !panel.current?.contains(e.target as Node) &&
        !trigger.current?.contains(e.target as Node)
      )
        setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  return (
    <div className="patch-repository-picker">
      <button
        ref={trigger}
        className="attached-trigger"
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Patch repository"
        onClick={() => setOpen(!open)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        <RepositoryLabel
          name={repositoryName(root.path)}
          branch={root.branch}
        />
        <ChevronDown size={14} />
      </button>
      {open && (
        <div
          ref={panel}
          popover="auto"
          role="menu"
          aria-label="Patch repositories"
          className="patch-repository-menu attached-dropdown"
          onToggle={(e) => {
            if ((e.nativeEvent as ToggleEvent).newState === "closed")
              setOpen(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              setOpen(false);
              trigger.current?.focus();
            } else if (
              ["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)
            ) {
              e.preventDefault();
              const rows = [
                ...panel.current!.querySelectorAll<HTMLButtonElement>("button"),
              ];
              const at = rows.indexOf(
                document.activeElement as HTMLButtonElement,
              );
              rows[
                e.key === "Home"
                  ? 0
                  : e.key === "End"
                    ? rows.length - 1
                    : (at + (e.key === "ArrowDown" ? 1 : -1) + rows.length) %
                      rows.length
              ]?.focus();
            }
          }}
        >
          <span className="attached-join" aria-hidden="true" />
          {roots.map((item) => (
            <button
              key={item.repoId}
              role="menuitemradio"
              aria-checked={item.repoId === root.repoId}
              onClick={() => {
                select(item.repoId);
                setOpen(false);
                trigger.current?.focus();
              }}
            >
              <RepositoryLabel
                name={repositoryName(item.path)}
                branch={item.branch}
              />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
