import {
  uniqueId,
  afterLayout,
  viewRef,
  viewState,
  type View,
} from "@ui/bindings";
import type { LucideIcon } from "@ui/icons";
import { useAttachedDropdown } from "../../shared/useAttachedDropdown";

export function LogVisibilityMenu({
  variant,
  label,
  menuLabel,
  icon: Icon,
  onOpen,
  children,
}: {
  variant: "repositories" | "columns";
  label: string;
  menuLabel: string;
  icon: LucideIcon;
  onOpen?: () => void;
  children: View;
}) {
  const id = uniqueId();
  const trigger = viewRef<HTMLButtonElement>(null);
  const panel = viewRef<HTMLDivElement>(null);
  const focusLast = viewRef(false);
  const [open, setOpen] = viewState(false);
  const repos = variant === "repositories";
  function show(last = false) {
    focusLast.current = last;
    onOpen?.();
    setOpen(true);
  }

  function items() {
    return Array.from(
      panel.current?.querySelectorAll<HTMLButtonElement>(
        '[role="menuitemcheckbox"]',
      ) ?? [],
    );
  }
  function close() {
    panel.current?.hidePopover?.();
    setOpen(false);
  }

  afterLayout(() => {
    if (!open) return;
    panel.current?.showPopover?.();
    const list = items();
    (list[focusLast.current ? list.length - 1 : 0] ?? panel.current)?.focus();
    focusLast.current = false;
    function outside(event: PointerEvent) {
      const target = event.target as Node;
      if (
        !panel.current?.contains(target) &&
        !trigger.current?.contains(target)
      ) {
        panel.current?.hidePopover?.();
        setOpen(false);
      }
    }
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  useAttachedDropdown(open, trigger, panel, repos ? "left" : "right");

  return (
    <div className={repos ? "log-repo-dropdown" : "log-view"}>
      <button
        ref={trigger}
        type="button"
        className={
          repos
            ? "log-repo-trigger attached-trigger"
            : "log-view-trigger attached-trigger"
        }
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => (open ? close() : show())}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            show(event.key === "ArrowUp");
          }
        }}
      >
        <Icon size={17} aria-hidden="true" /> <span>{label}</span>
      </button>
      {open && (
        <div
          ref={panel}
          id={id}
          role="menu"
          aria-label={menuLabel}
          tabIndex={-1}
          popover={
            typeof HTMLElement.prototype.showPopover === "function"
              ? "auto"
              : undefined
          }
          className={
            repos
              ? "log-repo-menu attached-dropdown"
              : "log-view-popup attached-dropdown"
          }
          onToggle={(event) => {
            if (event.newState === "closed") setOpen(false);
          }}
          onBlur={(event) => {
            if (
              event.relatedTarget &&
              !event.currentTarget.contains(
                event.relatedTarget instanceof Node
                  ? event.relatedTarget
                  : null,
              ) &&
              event.relatedTarget !== trigger.current
            )
              close();
          }}
          onKeyDown={(event) => {
            if (
              event.key === "Escape" ||
              (event.key === "Tab" && event.shiftKey)
            ) {
              event.preventDefault();
              event.stopPropagation();
              close();
              trigger.current?.focus();
              return;
            }
            if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key))
              return;
            event.preventDefault();
            event.stopPropagation();
            const list = items();
            if (!list.length) return;
            const index = list.findIndex(
              (item) => item === document.activeElement,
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
          <div
            className={repos ? "log-repo-list" : "log-view-list"}
            data-scroll-list=""
          >
            {children}
          </div>
        </div>
      )}
    </div>
  );
}
