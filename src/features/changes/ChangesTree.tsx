import { repositoryName } from "../../repositoryView";
import { Tooltip } from "../../shared/Tooltip";
import { useState, type ReactNode } from "react";
import {
  GitCompare,
  FileClock,
  FileCode2,
  Folder,
  ChevronDown,
} from "lucide-react";
import type { ChangeFile, ChangeGroup } from "./model";
import "./changes-tree.css";

type FolderNode = { folders: Map<string, FolderNode>; files: ChangeFile[] };
function folders(files: ChangeFile[]): FolderNode {
  const tree: FolderNode = { folders: new Map(), files: [] };
  for (const file of files) {
    let node = tree;
    for (const part of file.path.split("/").slice(0, -1)) {
      if (!node.folders.has(part))
        node.folders.set(part, { folders: new Map(), files: [] });
      node = node.folders.get(part)!;
    }
    node.files.push(file);
  }
  return tree;
}
function FileNodes({
  node,
  active,
  onSelect,
  onOpen,
  onHistory,
}: {
  node: FolderNode;
  active?: string;
  onSelect?: (file: ChangeFile) => void;
  onOpen?: (file: ChangeFile) => void;
  onHistory?: (file: ChangeFile) => void;
}) {
  return (
    <>
      {[...node.folders]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, child]) => (
          <details className="changes-directory" key={name} open>
            <summary>
              <ChevronDown size={13} />
              <Folder size={14} />
              <span>{name}</span>
            </summary>
            <FileNodes
              node={child}
              active={active}
              onSelect={onSelect}
              onOpen={onOpen}
              onHistory={onHistory}
            />
          </details>
        ))}
      {node.files.map((file) => (
        <div
          className="changes-file"
          key={file.key}
          data-status={file.status[0]}
        >
          <button
            aria-pressed={file.key === active}
            data-hint={
              file.oldPath ? `${file.oldPath} → ${file.path}` : file.path
            }
            onClick={() => onSelect?.(file)}
            onDoubleClick={() => onOpen?.(file)}
            onKeyDown={(event) => {
              if (onOpen && event.key === "Enter") {
                event.preventDefault();
                if (!event.repeat) onOpen(file);
              }
            }}
          >
            <FileCode2 size={14} />
            <span>{file.path.split("/").at(-1)}</span>
            {file.sourceLabel && <small>{file.sourceLabel}</small>}
            <small>{file.status}</small>
          </button>
          {onHistory && (
            <Tooltip inline label="File history">
              <button
                aria-label={`History ${file.path}`}
                onClick={() => onHistory(file)}
              >
                <FileClock size={14} />
              </button>
            </Tooltip>
          )}
        </div>
      ))}
    </>
  );
}
export function ChangesTree({
  groups,
  active,
  onSelect,
  onOpen,
  onHistory,
  showDiff,
  companion,
  footer,
  onGroupSelect,
}: {
  groups: ChangeGroup[];
  active?: string;
  onSelect?: (file: ChangeFile) => void;
  onOpen?: (file: ChangeFile) => void;
  onHistory?: (file: ChangeFile) => void;
  onGroupSelect?: (file: ChangeFile) => void;
  footer?: ReactNode;
  companion?: ReactNode;
  showDiff?: (files: ChangeFile[]) => void;
}) {
  const [picked, setPicked] = useState<string>();
  const [selectedGroup, setSelectedGroup] = useState("");
  const group =
    (!onGroupSelect
      ? groups.find((item) => item.key === selectedGroup)
      : undefined) ??
    groups.find((item) => item.files.some((file) => file.key === active)) ??
    groups[0];
  const repositories = new Map<string, ChangeFile[]>();
  for (const file of group?.files ?? []) {
    const existing = repositories.get(file.repoId);
    if (existing) existing.push(file);
    else repositories.set(file.repoId, [file]);
  }
  return (
    <section
      className={"changes-tree" + (showDiff || footer ? " with-actions" : "")}
      aria-label="Changes tree"
    >
      <div
        className="changes-tree-scroll"
        tabIndex={0}
        aria-label="Changed files"
      >
        <div>
          {groups.length > 1 && (
            <div className="changes-commit-tabs" aria-label="Changes by commit">
              {groups.map((item) => (
                <button
                  key={item.key}
                  aria-pressed={group?.key === item.key}
                  onClick={() => {
                    setSelectedGroup(item.key);
                    if (item.files[0]) onGroupSelect?.(item.files[0]);
                  }}
                  data-hint={item.label}
                >
                  <span className="menu-text">{item.label}</span>
                </button>
              ))}
            </div>
          )}
          {!group?.files.length && <p>No changed files</p>}
          {[...repositories].map(([repoId, files]) => (
            <div key={repoId} className="changes-repository">
              {repositories.size > 1 && (
                <strong data-hint={files[0].repository}>
                  {repositoryName(files[0].repository)}
                </strong>
              )}
              <FileNodes
                node={folders(files)}
                active={active ?? picked}
                onOpen={onOpen}
                onSelect={(file) => {
                  setPicked(file.key);
                  onSelect?.(file);
                }}
                onHistory={onHistory}
              />
            </div>
          ))}
        </div>
      </div>
      {(showDiff || footer) && (
        <div className="changes-tree-actions">
          {footer}
          <div className="tree-action-buttons">
            <button
              className="show-diff"
              aria-label="View diff"
              data-hint="View diff"
              disabled={!showDiff || !groups.some((item) => item.files.length)}
              onClick={() => showDiff?.(groups.flatMap((item) => item.files))}
            >
              <GitCompare aria-hidden="true" size={18} /> <span>View diff</span>
            </button>
            {companion}
          </div>
        </div>
      )}
    </section>
  );
}
