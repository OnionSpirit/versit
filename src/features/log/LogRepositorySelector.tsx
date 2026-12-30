import { useLayoutEffect, useRef, useState } from "react";
import { Eye, EyeOff, RefreshCw } from "lucide-react";
import type { Snapshot } from "../../ipc/repository";
import { repositoryName } from "../../repositoryView";
import { Tooltip } from "../../shared/Tooltip";
import { LogVisibilityMenu } from "./LogVisibilityMenu";

type Props = {
  roots: Snapshot[];
  colors: ReadonlyMap<string, string>;
  hidden: string[];
  onChange: (hidden: string[]) => void;
  onRefresh: () => void;
};

export function LogRepositorySelector({
  roots,
  colors,
  hidden,
  onChange,
  onRefresh,
}: Props) {
  const space = useRef<HTMLDivElement>(null);
  const items = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState(false);
  const restore = useRef<string | null>(null);

  useLayoutEffect(() => {
    const area = space.current!;
    const row = items.current!;
    const measure = () => {
      // The invisible inline strip keeps its intrinsic width in menu mode.
      const exceeds =
        row.getBoundingClientRect().width > area.getBoundingClientRect().width;
      const active = document.activeElement;
      if (
        active instanceof HTMLElement &&
        area.contains(active) &&
        row.contains(active) === exceeds
      ) {
        restore.current = active.dataset.repoId ?? "";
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

  useLayoutEffect(() => {
    const id = restore.current;
    if (id === null) return;
    restore.current = null;
    const buttons = Array.from(items.current!.querySelectorAll("button"));
    const target = buttons.find((button) => button.dataset.repoId === id);
    if (overflow) {
      space
        .current!.querySelector<HTMLButtonElement>(".log-repo-trigger")
        ?.focus();
    } else {
      (target ?? buttons[0])?.focus();
    }
  }, [overflow]);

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
    const Icon = checked ? Eye : EyeOff;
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
        type="button"
        data-repo-id={repoId}
        className={inMenu ? "menu-row" : undefined}
        role={inMenu ? "menuitemcheckbox" : undefined}
        tabIndex={inMenu ? -1 : undefined}
        aria-label={name}
        aria-checked={inMenu ? checked : undefined}
        aria-pressed={inMenu ? undefined : checked}
        aria-description={path + ". " + hint}
        data-hint={path + "\n" + hint}
        style={{ color: colors.get(repoId) }}
        onClick={(event) => select(event.ctrlKey)}
        onKeyDown={(event) => {
          if (event.ctrlKey && (event.key === "Enter" || event.key === " ")) {
            event.preventDefault();
            if (!event.repeat) select(true);
          }
        }}
      >
        {inMenu && <Icon size={16} aria-hidden="true" />}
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
        <div
          className="log-repo-scroll"
          aria-hidden={overflow}
          inert={overflow}
        >
          <div className="log-repo-items" ref={items}>
            {roots.map((root) => choice(root, false))}
          </div>
        </div>
        {overflow && (
          <LogVisibilityMenu
            variant="repositories"
            label="Visibility"
            icon={Eye}
            menuLabel="Repository visibility"
          >
            {roots.map((root) => choice(root, true))}
          </LogVisibilityMenu>
        )}
      </div>
    </div>
  );
}
