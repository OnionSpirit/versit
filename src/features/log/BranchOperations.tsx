import type * as UI from "@ui/bindings";
import { uniqueId, afterLayout, viewRef, viewState } from "@ui/bindings";
import {
  ArrowRightLeft,
  ChevronDown,
  Star,
  Copy,
  GitMerge,
  GitPullRequestArrow,
  Plus,
} from "@ui/icons";
import { shortcutKey } from "../../shared/shortcut";
import { BranchLabel } from "../../shared/BranchLabel";
import { useAttachedDropdown } from "../../shared/useAttachedDropdown";
import type { Branch } from "../../ipc/history";
import "./branch-actions.css";
import type { IntegrationKind } from "../replay/Integration";

export function BranchOperations({
  branch,
  favorite,
  toggleFavorite,
  choose,
  selected,
  hint,
  disabled,
  locked,
  switchBranch,
  create,
  integrate,
  copy,
}: {
  branch: Branch;
  favorite: boolean;
  toggleFavorite: () => void;
  choose?: () => void;
  selected: boolean;
  hint: string;
  disabled: boolean;
  locked: boolean;
  switchBranch: () => void;
  create: () => void;
  integrate: (kind: IntegrationKind) => void;
  copy: () => void;
}) {
  const ref = viewRef<HTMLDivElement>(null);
  const opener = viewRef<HTMLButtonElement | null>(null);
  const panel = viewRef<HTMLDivElement>(null);
  const id = uniqueId();
  const [direction, setDirection] = viewState<"up" | "down">();
  const open = !!direction;
  const unavailable = locked || !!branch.readOnly;
  const items = [
    {
      id: "switch",
      label: branch.kind === "remote" ? "Check out as local branch…" : "Switch",
      icon: ArrowRightLeft,
      action: switchBranch,
      disabled: unavailable || !!branch.worktree || branch.current,
    },
    {
      id: "create",
      label: "New branch from here…",
      icon: Plus,
      action: create,
      disabled: unavailable,
    },
    {
      id: "rebase",
      label: "Rebase onto this branch…",
      icon: GitPullRequestArrow,
      action: () => integrate("rebase"),
      disabled: unavailable || branch.current,
    },
    {
      id: "merge",
      label: "Merge from this branch…",
      icon: GitMerge,
      action: () => integrate("merge"),
      disabled: unavailable || branch.current,
    },
    {
      id: "copy",
      label: "Copy branch name",
      icon: Copy,
      action: copy,
      disabled: false,
    },
  ];
  function show(source: HTMLButtonElement) {
    opener.current = source;
    const rect = ref.current!.getBoundingClientRect();
    setDirection(
      innerHeight - rect.bottom < 230 && rect.top > innerHeight - rect.bottom
        ? "up"
        : "down",
    );
  }
  function close(focus = false) {
    if (focus) opener.current?.focus({ preventScroll: true });
    setDirection(undefined);
  }
  function buttons() {
    return Array.from(
      panel.current?.querySelectorAll<HTMLButtonElement>("button:enabled") ??
        [],
    );
  }
  afterLayout(() => {
    if (!open) return;
    const node = panel.current!;
    node.showPopover?.();
    buttons()[0]?.focus({ preventScroll: true });
    const outside = (e: PointerEvent) => {
      if (
        !node.contains(e.target as Node) &&
        !ref.current?.contains(e.target as Node)
      )
        close();
    };
    const scroll = (e: Event) => {
      if (e.target instanceof Element && e.target.contains(ref.current))
        close();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("scroll", scroll, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("scroll", scroll, true);
    };
  }, [open]);
  useAttachedDropdown(open, ref, panel, "left", direction);
  const menuProps = {
    "aria-haspopup": "menu" as const,
    "aria-expanded": open,
    "aria-controls": open ? id : undefined,
    onClick: (e: UI.MouseEvent<HTMLButtonElement>) =>
      open ? close(true) : show(e.currentTarget),
    onKeyDown: (e: UI.KeyboardEvent<HTMLButtonElement>) => {
      if (e.key === "ArrowDown" || e.key === "ArrowRight") {
        e.preventDefault();
        e.stopPropagation();
        show(e.currentTarget);
      }
    },
  };
  const details = [
    branch.readOnly && "Read only",
    branch.upstream && "↑ " + branch.upstream.replace("refs/remotes/", ""),
    branch.worktree && (branch.current ? "Here" : "Another worktree"),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div
      ref={ref}
      className="branch-menu-row attached-trigger"
      role="group"
      aria-expanded={open}
      data-selected={selected || undefined}
      data-current={branch.current || undefined}
      onKeyDown={(event) => {
        if (
          (event.ctrlKey || event.metaKey) &&
          !event.altKey &&
          shortcutKey(event)?.toLowerCase() === "c"
        ) {
          event.preventDefault();
          copy();
        }
      }}
    >
      <button
        type="button"
        className={
          "menu-row branch-name " +
          (choose ? "branch-filter" : "branch-menu-item")
        }
        aria-current={branch.current || undefined}
        aria-label={branch.name}
        data-hint={
          choose
            ? hint
            : branch.current
              ? "Current branch"
              : branch.worktree
                ? "Worktree · " + branch.worktree
                : branch.refName
        }
        {...(choose
          ? {
              "aria-pressed": selected,
              onClick: () => {
                close();
                choose();
              },
            }
          : { ...menuProps, disabled })}
      >
        <BranchLabel branch={branch} hint={branch.name}>
          {details && (
            <small
              className="menu-text branch-upstream"
              data-hint={branch.upstream ?? details}
            >
              {details}
            </small>
          )}
        </BranchLabel>
      </button>
      <button
        type="button"
        className="branch-row-action"
        aria-label={"Favorite branch " + branch.name}
        data-hint="Favorite branch"
        aria-pressed={favorite}
        onClick={() => {
          close();
          toggleFavorite();
        }}
      >
        <Star
          size={14}
          fill={favorite ? "currentColor" : "none"}
          aria-hidden="true"
        />
      </button>
      <button
        type="button"
        className="branch-dropdown"
        aria-label={"Actions for " + branch.name}
        data-hint="Branch actions"
        disabled={disabled}
        {...menuProps}
      >
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open && (
        <div
          ref={panel}
          id={id}
          role="menu"
          aria-label={"Actions for " + branch.name}
          className="branch-operations attached-dropdown"
          popover={
            typeof HTMLElement.prototype.showPopover === "function"
              ? "manual"
              : undefined
          }
          onBlur={(e) => {
            if (
              e.relatedTarget &&
              !e.currentTarget.contains(
                e.relatedTarget instanceof Node ? e.relatedTarget : null,
              ) &&
              !ref.current?.contains(
                e.relatedTarget instanceof Node ? e.relatedTarget : null,
              )
            )
              close();
          }}
          onKeyDown={(e) => {
            if (
              e.key === "Escape" ||
              e.key === "ArrowLeft" ||
              e.key === "Tab"
            ) {
              e.stopPropagation();
              e.preventDefault();
              close(true);
              return;
            }
            if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key))
              return;
            e.stopPropagation();
            e.preventDefault();
            const list = buttons(),
              i = list.indexOf(document.activeElement as HTMLButtonElement);
            list[
              e.key === "Home"
                ? 0
                : e.key === "End"
                  ? list.length - 1
                  : (i + (e.key === "ArrowDown" ? 1 : -1) + list.length) %
                    list.length
            ]?.focus();
          }}
        >
          <span className="attached-join" aria-hidden="true" />
          <div className="branch-operations-list" data-scroll-list>
            {items.map(
              ({
                id: action,
                label,
                icon: Icon,
                action: select,
                disabled: blocked,
              }) => (
                <button
                  role="menuitem"
                  type="button"
                  tabIndex={-1}
                  key={action}
                  data-action={action}
                  disabled={disabled || blocked}
                  onClick={() => {
                    close(true);
                    select();
                  }}
                >
                  <Icon size={16} />
                  <span>{label}</span>
                </button>
              ),
            )}
          </div>
        </div>
      )}
    </div>
  );
}
