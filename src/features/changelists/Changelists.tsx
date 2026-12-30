import { Tooltip } from "../../shared/Tooltip";
import { useState } from "react";
import { ChevronRight, FileCode2, Plus, Settings2 } from "lucide-react";
import type { Entry, Snapshot } from "../../ipc/repository";
import { useLists, type List } from "./model";
import "./changelists.css";

export type Selection =
  "all" | { layer: "staged" | "unstaged"; indices: number[]; patch: string };
export type Props = {
  allowCreate?: boolean;
  root: Snapshot;
  tabId: string;
  selectedId?: string;
  onSelect: (file: Entry) => void;
  selections: Record<string, Selection>;
  onToggle: (ids: string[], checked: boolean) => void;
  disabled: boolean;
  untrackedOpen: boolean;
  onUntrackedOpen: (open: boolean) => void;
};
function Box({
  label,
  checked,
  partial,
  disabled,
  change,
}: {
  label: string;
  checked: boolean;
  partial: boolean;
  disabled: boolean;
  change: (value: boolean) => void;
}) {
  return (
    <input
      type="checkbox"
      aria-label={label}
      aria-checked={partial ? "mixed" : checked}
      checked={checked}
      disabled={disabled}
      ref={(el) => {
        if (el) el.indeterminate = partial;
      }}
      onChange={(e) => change(e.target.checked)}
    />
  );
}
export function Changelists({
  allowCreate = true,
  root,
  selectedId,
  onSelect,
  selections,
  onToggle,
  disabled,
  untrackedOpen,
  onUntrackedOpen,
}: Props) {
  const [model, setModel] = useLists(root.path, root.files);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [editor, setEditor] = useState<{
    id: string | null;
    name: string;
  } | null>(null);
  const [managing, setManaging] = useState<string | null>(null);
  const [error, setError] = useState("");
  function save() {
    const name = editor?.name.trim() ?? "";
    if (
      !name ||
      name.length > 100 ||
      model.lists.some((l) => l.name === name && l.id !== editor?.id)
    ) {
      setError("Enter a unique name of up to 100 characters.");
      return;
    }
    setModel((prev) =>
      editor?.id
        ? {
            ...prev,
            lists: prev.lists.map((l) =>
              l.id === editor.id ? { ...l, name } : l,
            ),
          }
        : {
            ...prev,
            lists: [...prev.lists, { id: crypto.randomUUID(), name }],
          },
    );
    setEditor(null);
    setError("");
  }
  function remove(id: string) {
    setModel((prev) => ({
      ...prev,
      lists: prev.lists.filter((l) => l.id !== id),
      active: prev.active === id ? "default" : prev.active,
      paths: Object.fromEntries(
        Object.entries(prev.paths).map(([p, l]) => [
          p,
          l === id ? "default" : l,
        ]),
      ),
    }));
    setManaging(null);
  }
  function row(file: Entry, untracked: boolean) {
    const selected = selections[file.id];
    const partial = !!selected && selected !== "all";
    const conflict = file.xy.includes("U") || ["AA", "DD"].includes(file.xy);
    const name = file.oldPath ? file.oldPath + " → " + file.path : file.path;
    return (
      <div className="changelist-row" key={file.id}>
        <Box
          label={"Include " + file.path}
          checked={selected === "all"}
          partial={partial}
          disabled={disabled || conflict}
          change={(checked) => onToggle([file.id], checked)}
        />
        <button
          className="file-row"
          disabled={disabled}
          aria-current={file.id === selectedId}
          data-hint={name}
          onClick={() => onSelect(file)}
        >
          <FileCode2 size={15} />
          <span dir="auto">{name}</span>
          <small
            className={untracked ? "plus" : conflict ? "minus" : "modified"}
          >
            {untracked ? "?" : conflict ? "!" : file.xy.replaceAll(".", "")}
          </small>
        </button>
        {!untracked && model.lists.length > 1 && (
          <select
            aria-label={"Changelist for " + file.path}
            disabled={disabled}
            value={model.paths[file.path] ?? model.active}
            onChange={(e) =>
              setModel((prev) => ({
                ...prev,
                paths: { ...prev.paths, [file.path]: e.target.value },
              }))
            }
          >
            {model.lists.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        )}
      </div>
    );
  }
  function group(list: List | null) {
    const untracked = !list;
    const files = root.files.filter((f) =>
      untracked
        ? f.xy === "??"
        : f.xy !== "??" && (model.paths[f.path] ?? model.active) === list.id,
    );
    const count = files.filter((f) => selections[f.id]).length;
    const all =
      files.length > 0 && files.every((f) => selections[f.id] === "all");
    const isOpen = untracked ? untrackedOpen : (open[list.id] ?? true);
    const title = list?.name ?? "Untracked Files";
    const eligible = files
      .filter((f) => !f.xy.includes("U") && !["AA", "DD"].includes(f.xy))
      .map((f) => f.id);
    return (
      <section key={list?.id ?? "untracked"}>
        <div className="group">
          <button
            aria-expanded={isOpen}
            onClick={() =>
              untracked
                ? onUntrackedOpen(!isOpen)
                : setOpen({ ...open, [list.id]: !isOpen })
            }
          >
            <ChevronRight size={15} />
            <span>{title}</span>
            <small>
              {count ? count + "/" : ""}
              {files.length}
            </small>
            {list?.id === model.active && (
              <small data-hint="Active changelist">●</small>
            )}
          </button>
          {list && (
            <>
              <Box
                label={"Include changelist " + title}
                checked={all}
                partial={count > 0 && !all}
                disabled={disabled || !eligible.length}
                change={(checked) => onToggle(eligible, checked)}
              />
              <Tooltip inline label={"Configure " + title}>
                <button
                  className="list-settings"
                  aria-label={"Configure " + title}
                  onClick={() =>
                    setManaging(managing === list.id ? null : list.id)
                  }
                >
                  <Settings2 size={13} />
                </button>
              </Tooltip>
            </>
          )}
        </div>
        {list && managing === list.id && (
          <div className="list-actions">
            <button
              disabled={disabled || model.active === list.id}
              onClick={() => {
                setModel((prev) => ({ ...prev, active: list.id }));
                setManaging(null);
              }}
            >
              Set active
            </button>
            <button
              disabled={disabled}
              onClick={() => {
                setEditor({ id: list.id, name: list.name });
                setManaging(null);
              }}
            >
              Rename
            </button>
            {list.id !== "default" && (
              <button disabled={disabled} onClick={() => remove(list.id)}>
                Delete and move files to Changes
              </button>
            )}
          </div>
        )}
        {isOpen && files.map((f) => row(f, untracked))}
      </section>
    );
  }
  return (
    <div className="changelists">
      {allowCreate && (
        <div className="lists-toolbar">
          <button
            disabled={disabled || model.lists.length >= 100}
            onClick={() => {
              setEditor({ id: null, name: "" });
              setError("");
            }}
          >
            <Plus size={14} />
            <span>New changelist</span>
          </button>
        </div>
      )}
      {editor && (
        <form
          className="list-editor"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <input
            autoFocus
            aria-label="Changelist name"
            value={editor.name}
            onChange={(e) => setEditor({ ...editor, name: e.target.value })}
            maxLength={100}
          />
          <button disabled={disabled}>Save</button>
          <button
            type="button"
            onClick={() => {
              setEditor(null);
              setError("");
            }}
          >
            Cancel
          </button>
          {error && <p role="alert">{error}</p>}
        </form>
      )}
      {model.lists.map(group)}
      {group(null)}
    </div>
  );
}
