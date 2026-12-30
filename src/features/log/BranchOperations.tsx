import { useId, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowRightLeft,
  ChevronDown,
  Copy,
  GitMerge,
  GitPullRequestArrow,
  Plus,
} from "lucide-react";
import { BranchLabel } from "../../shared/BranchLabel";
import { useAttachedDropdown } from "../../shared/useAttachedDropdown";
import type { Branch } from "../../ipc/history";
import type { IntegrationKind } from "../replay/Integration";

export function BranchOperations({
  branch,
  disabled,
  locked,
  known,
  switchBranch,
  create,
  integrate,
  copy,
}: {
  branch: Branch;
  disabled: boolean;
  locked: boolean;
  known: boolean;
  switchBranch: () => void;
  create: () => void;
  integrate: (kind: IntegrationKind) => void;
  copy: () => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  const [direction, setDirection] = useState<"up" | "down">();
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
      disabled: unavailable || known || branch.current,
    },
    {
      id: "merge",
      label: "Merge from this branch…",
      icon: GitMerge,
      action: () => integrate("merge"),
      disabled: unavailable || known || branch.current,
    },
    {
      id: "copy",
      label: "Copy branch name",
      icon: Copy,
      action: copy,
      disabled: false,
    },
  ];
  function show() {
    const rect = ref.current!.getBoundingClientRect();
    setDirection(
      innerHeight - rect.bottom < 230 && rect.top > innerHeight - rect.bottom
        ? "up"
        : "down",
    );
  }
  function close(focus = false) {
    if (focus) ref.current?.focus({ preventScroll: true });
    setDirection(undefined);
  }
  function buttons() {
    return Array.from(
      panel.current?.querySelectorAll<HTMLButtonElement>("button:enabled") ??
        [],
    );
  }
  useLayoutEffect(() => {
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
  return (
    <>
      <button
        type="button"
        ref={ref}
        className="menu-row branch-menu-item attached-trigger"
        disabled={disabled}
        aria-current={branch.current || undefined}
        aria-label={branch.name}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        data-hint={
          branch.current
            ? "Current branch"
            : branch.worktree
              ? "Worktree · " + branch.worktree
              : branch.refName
        }
        onClick={() => (open ? close(true) : show())}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowRight") {
            event.preventDefault();
            event.stopPropagation();
            show();
          }
        }}
      >
        <BranchLabel branch={branch} hint={branch.name} />
        <small
          className="menu-text branch-upstream"
          data-hint={branch.upstream ?? undefined}
        >
          {branch.upstream?.replace("refs/remotes/", "")}
        </small>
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
              !e.currentTarget.contains(e.relatedTarget) &&
              e.relatedTarget !== ref.current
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
                  data-hint={
                    known && (action === "merge" || action === "rebase")
                      ? "Track this repository to change its history."
                      : undefined
                  }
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
    </>
  );
}
