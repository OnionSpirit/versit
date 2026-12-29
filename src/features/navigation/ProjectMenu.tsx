import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check, ChevronDown, FolderGit2, FolderOpen, X } from "lucide-react";
import type { Choice } from "../../ipc/repository";
import { useAttachedDropdown } from "../../shared/useAttachedDropdown";
import "./navigation.css";
import "../../shared/menu.css";

type Props = {
  title: string;
  recent: Choice[];
  busy: boolean;
  choose: (id: string) => void;
  navigate: () => void;
  currentPath?: string;
  currentId?: string;
  onOpen?: () => void;
  closeProject?: () => void;
};
export function ProjectMenu({
  title,
  recent,
  busy,
  choose,
  navigate,
  currentPath,
  currentId,
  onOpen,
  closeProject,
}: Props) {
  const [open, setOpen] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const focusedItem = useRef<string | null>(null);
  useAttachedDropdown(open, trigger, menu, "left");
  useLayoutEffect(() => {
    if (!open || menu.current?.contains(document.activeElement)) return;
    const entries = Array.from(
      menu.current?.querySelectorAll<HTMLButtonElement>(
        "button:enabled:not([data-scroll-jump])",
      ) ?? [],
    );
    const restored = entries.find(
      (entry) => entry.dataset.projectPath === focusedItem.current,
    );
    (restored ?? entries[0])?.focus();
  }, [open, recent, busy]);
  function close() {
    setOpen(false);
    trigger.current?.focus();
  }
  useEffect(() => {
    if (!open) return;
    function outside(event: PointerEvent) {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  function move(key: string) {
    const entries = Array.from(
      menu.current?.querySelectorAll<HTMLButtonElement>(
        "button:enabled:not([data-scroll-jump])",
      ) ?? [],
    );
    const index = entries.indexOf(document.activeElement as HTMLButtonElement);
    if (key === "ArrowDown") entries[(index + 1) % entries.length]?.focus();
    if (key === "ArrowUp")
      entries[(index - 1 + entries.length) % entries.length]?.focus();
    if (key === "Home") entries[0]?.focus();
    if (key === "End") entries.at(-1)?.focus();
  }
  return (
    <div ref={container} className="project-menu recent-menu">
      <button
        ref={trigger}
        className="project-menu-trigger attached-trigger"
        disabled={busy}
        aria-label={"Projects · " + title}
        aria-description={currentPath}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          if (!open) onOpen?.();
          setOpen((value) => !value);
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            if (!open) onOpen?.();
            setOpen(true);
          }
        }}
      >
        <FolderGit2 size={17} />
        <span>{title}</span>
        <ChevronDown size={13} />
      </button>
      {open && (
        <div
          ref={menu}
          className="project-menu-list attached-dropdown"
          role="menu"
          onBlur={(event) => {
            if (
              event.relatedTarget &&
              !container.current?.contains(event.relatedTarget as Node)
            )
              setOpen(false);
          }}
          aria-label="Projects"
          onFocusCapture={(event) => {
            focusedItem.current =
              event.target instanceof HTMLButtonElement
                ? (event.target.dataset.projectPath ?? null)
                : null;
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              close();
            }
            if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
              event.preventDefault();
              move(event.key);
            }
          }}
        >
          <span className="attached-join" aria-hidden="true" />
          <div
            className="project-menu-recent"
            role="group"
            aria-label="Recent projects"
          >
            {recent.map((item) => (
              <button
                key={item.id}
                className="menu-row"
                aria-label={
                  (item.path.split("/").pop() || item.path) + " · " + item.path
                }
                data-project-path={item.path}
                role="menuitem"
                data-hint={item.path}
                disabled={busy}
                aria-current={
                  (
                    currentId
                      ? item.openProjectId === currentId
                      : item.path === currentPath
                  )
                    ? "page"
                    : undefined
                }
                onClick={() => {
                  close();
                  choose(item.id);
                }}
              >
                <FolderGit2 size={16} />
                <strong className="menu-text">
                  {item.path.split("/").pop() || item.path}
                </strong>
                <span />
                <span className="menu-state" aria-hidden="true">
                  {(currentId
                    ? item.openProjectId === currentId
                    : item.path === currentPath) && <Check size={14} />}
                </span>
              </button>
            ))}
          </div>
          <div role="separator" />
          <div
            className="project-menu-actions"
            role="group"
            aria-label="Project actions"
          >
            <button
              role="menuitem"
              className="menu-row"
              data-project-path="open"
              disabled={busy}
              onClick={() => {
                close();
                navigate();
              }}
            >
              <FolderOpen size={16} />
              <span className="menu-text">Open…</span>
              <span />
              <span />
            </button>
            {closeProject && (
              <button
                role="menuitem"
                data-project-path="close"
                className="menu-row"
                disabled={busy}
                onClick={() => {
                  close();
                  closeProject();
                }}
              >
                <X size={16} />
                <span className="menu-text">Close Project</span>
                <span />
                <span />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
