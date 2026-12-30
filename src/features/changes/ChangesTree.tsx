import { Tooltip } from "../../shared/Tooltip";
import { derived, viewState, type View } from "@ui/bindings";
import {
  GitCompare,
  FileClock,
  FileCode2,
  Folder,
  ChevronDown,
} from "@ui/icons";
import type { ChangeFile, ChangeGroup } from "./model";
import { changeTree, type ChangeTree } from "./treeEngine";
import "./changes-tree.css";

function FileNodes({
  tree,
  index,
  files,
  active,
  onSelect,
  onOpen,
  onHistory,
}: {
  tree: ChangeTree;
  index: number;
  files: ChangeFile[];
  active?: string;
  onSelect?: (file: ChangeFile) => void;
  onOpen?: (file: ChangeFile) => void;
  onHistory?: (file: ChangeFile) => void;
}) {
  const node = tree.nodes[index];
  return (
    <>
      {node.folders.map(({ name, node: child }) => (
        <details className="changes-directory" key={name} open>
          <summary>
            <ChevronDown size={13} />
            <Folder size={14} />
            <span>{name}</span>
          </summary>
          <FileNodes
            tree={tree}
            index={child}
            files={files}
            active={active}
            onSelect={onSelect}
            onOpen={onOpen}
            onHistory={onHistory}
          />
        </details>
      ))}
      {node.files.map((fileIndex) => {
        const file = files[fileIndex];
        return (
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
              <span>{tree.names[fileIndex]}</span>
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
        );
      })}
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
  footer?: View;
  companion?: View;
  showDiff?: (files: ChangeFile[]) => void;
}) {
  const [picked, setPicked] = viewState<string>();
  const [selectedGroup, setSelectedGroup] = viewState("");
  const group =
    (!onGroupSelect
      ? groups.find((item) => item.key === selectedGroup)
      : undefined) ??
    groups.find((item) => item.files.some((file) => file.key === active)) ??
    groups[0];
  const files = group?.files;
  const tree = derived(() => changeTree(files ?? []), [files]);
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
          {tree.repositories.map(({ repoId, name, repository, root }) => (
            <div key={repoId} className="changes-repository">
              {tree.repositories.length > 1 && (
                <strong data-hint={repository}>{name}</strong>
              )}
              <FileNodes
                tree={tree}
                index={root}
                files={files ?? []}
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
