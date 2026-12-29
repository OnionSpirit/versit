import { useId, useLayoutEffect, useRef, useState } from "react";
import { Check, Folders, RefreshCw } from "lucide-react";
import type { Snapshot } from "../../ipc/repository";
import { repositoryName } from "../../repositoryView";
import { Tooltip } from "../../shared/Tooltip";
import { useAttachedDropdown } from "../../shared/useAttachedDropdown";
import { repositoryColor } from "./globalGraph";

type Props = {
  roots: Snapshot[];
  hidden: string[];
  onChange: (hidden: string[]) => void;
  onRefresh: () => void;
};

export function LogRepositorySelector({
  roots,
  hidden,
  onChange,
  onRefresh,
}: Props) {
  const space = useRef<HTMLDivElement>(null);
  const items = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const [overflow, setOverflow] = useState(false);
  const [open, setOpen] = useState(false);

  useLayoutEffect(() => {
    const area = space.current!;
    const row = items.current!;
    const measure = () => {
      // The available width includes the menu button, so showing it never
      // changes the threshold for hiding it again.
      const exceeds =
        row.getBoundingClientRect().width > area.getBoundingClientRect().width;
      if (!exceeds) {
        const active = document.activeElement;
        if (menu.current?.contains(active) || trigger.current === active) {
          const index = menuItems().findIndex((item) => item === active);
          (
            row.children[Math.max(0, index)] as HTMLElement | undefined
          )?.focus();
        }
        setOpen(false);
      }
      setOverflow(exceeds);
    };
    measure();
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(measure);
    observer?.observe(row);
    observer?.observe(area);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  function menuItems() {
    return Array.from(
      menu.current?.querySelectorAll<HTMLButtonElement>(
        '[role="menuitemcheckbox"]',
      ) ?? [],
    );
  }

  useAttachedDropdown(open, trigger, menu, "right");
  useLayoutEffect(() => {
    if (!open) return;
    menuItems()[0]?.focus();
    function outside(event: PointerEvent) {
      const target = event.target as Node;
      if (!menu.current?.contains(target) && !trigger.current?.contains(target))
        setOpen(false);
    }
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  const excluded = new Set(hidden);
  const visible = roots.filter((root) => !excluded.has(root.repoId));
  function choice(root: Snapshot, inMenu: boolean) {
    const { repoId, path } = root;
    const name = repositoryName(path);
    const checked = !excluded.has(repoId);
    const only = checked && visible.length === 1;
    const hint = only
      ? "Click to toggle visibility. Ctrl+click to show all repositories."
      : "Click to toggle visibility. Ctrl+click to show only this repository.";
    function select(ctrl: boolean) {
      if (ctrl) {
        onChange(
          only
            ? []
            : roots
                .filter((other) => other.repoId !== repoId)
                .map((other) => other.repoId),
        );
      } else {
        onChange(
          checked ? [...hidden, repoId] : hidden.filter((id) => id !== repoId),
        );
      }
    }
    return (
      <button
        key={repoId}
        className={inMenu ? "menu-row" : undefined}
        role={inMenu ? "menuitemcheckbox" : undefined}
        tabIndex={inMenu ? -1 : undefined}
        aria-label={name}
        aria-checked={inMenu ? checked : undefined}
        aria-pressed={inMenu ? undefined : checked}
        aria-description={path + ". " + hint}
        data-hint={path + "\n" + hint}
        style={{ color: repositoryColor(repoId) }}
        onClick={(event) => select(event.ctrlKey)}
        onKeyDown={(event) => {
          if (event.ctrlKey && (event.key === "Enter" || event.key === " ")) {
            event.preventDefault();
            if (!event.repeat) select(true);
          }
        }}
      >
        {inMenu && (
          <span aria-hidden="true">{checked && <Check size={16} />}</span>
        )}
        <span className="menu-text">
          {name}
          {inMenu && <small className="menu-text">{path}</small>}
        </span>
      </button>
    );
  }

  return (
    <div className="global-log-roots">
      <Tooltip label="Refresh history">
        <button aria-label="Refresh history" onClick={onRefresh}>
          <RefreshCw size={15} />
        </button>
      </Tooltip>
      <div className="log-repo-space" ref={space}>
        <div className="log-repo-scroll">
          <div className="log-repo-items" ref={items}>
            {roots.map((root) => choice(root, false))}
          </div>
        </div>
        {overflow && (
          <button
            ref={trigger}
            className="log-repo-trigger attached-trigger"
            aria-haspopup="menu"
            aria-controls={open ? menuId : undefined}
            aria-expanded={open}
            aria-description="Choose which repositories appear in the graph"
            onClick={() => setOpen(!open)}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                setOpen(true);
              }
            }}
          >
            <Folders size={17} aria-hidden="true" /> Repos
          </button>
        )}
        {open && (
          <div
            className="log-repo-menu attached-dropdown"
            role="menu"
            aria-label="Repositories"
            ref={menu}
            id={menuId}
            onBlur={(event) => {
              if (
                event.relatedTarget &&
                !event.currentTarget.contains(event.relatedTarget) &&
                event.relatedTarget !== trigger.current
              )
                setOpen(false);
            }}
            onKeyDown={(event) => {
              if (
                event.key === "Escape" ||
                (event.key === "Tab" && event.shiftKey)
              ) {
                event.preventDefault();
                event.stopPropagation();
                setOpen(false);
                trigger.current?.focus();
              }
              if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key))
                return;
              event.preventDefault();
              const list = menuItems();
              const index = list.findIndex(
                (el) => el === document.activeElement,
              );
              const next =
                event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? list.length - 1
                    : (index +
                        (event.key === "ArrowDown" ? 1 : -1) +
                        list.length) %
                      list.length;
              list[next]?.focus();
            }}
          >
            <span className="attached-join" aria-hidden="true" />
            <div className="log-repo-list" data-scroll-list="">
              {roots.map((root) => choice(root, true))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
