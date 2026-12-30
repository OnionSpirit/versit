import { readMetric } from "../theme/metrics";
import { createPortal } from "react-dom";
import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useId } from "react";
import type { Point, Rect } from "./submenuGeometry";
import "./menu.css";

export type ActiveMenu = {
  id: symbol;
  protects: (point: Point) => boolean;
  close: () => void;
  contains: (node: Node | null) => boolean;
  hasModal: () => boolean;
};
const SubmenuContext = createContext<{ current: ActiveMenu | null } | null>(
  null,
);
export function SideSubmenuGroup({
  children,
  controller,
}: {
  children: ReactNode;
  controller?: { current: ActiveMenu | null };
}) {
  const active = useRef<ActiveMenu | null>(null);
  return (
    <SubmenuContext.Provider value={controller ?? active}>
      {children}
    </SubmenuContext.Provider>
  );
}
import { inSubmenuRegion, submenuPlacement } from "./submenuGeometry";

export function SideSubmenu({
  label,
  summary,
  displayLabel,
  trailingAction,
  clickOnly = false,
  className,
  children,
}: {
  label: string;
  summary?: string;
  displayLabel?: string;
  trailingAction?: ReactNode;
  clickOnly?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const group = useContext(SubmenuContext);
  const menuId = useId();
  const geometry = useRef<
    { source: Rect; menu: Rect; rowHeight: number } | undefined
  >(undefined);
  const reposition = useRef<(() => void) | null>(null);
  const focusFrame = useRef<number | undefined>(undefined);
  const id = useRef(Symbol());
  const [open, setOpen] = useState(false);
  const portalHost = useRef<HTMLElement | null>(null);
  const source = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const childrenGroup = useRef<ActiveMenu | null>(null);
  const pointer = useRef(false);
  function close() {
    if (group?.current?.id === id.current) group.current = null;
    geometry.current = undefined;
    if (focusFrame.current !== undefined)
      cancelAnimationFrame(focusFrame.current);
    setOpen(false);
  }
  // Filtering can move a row without resizing either rectangle.
  useLayoutEffect(() => {
    reposition.current?.();
  });
  useLayoutEffect(() => {
    if (!open) return;
    function position() {
      if (!source.current || !menu.current) return;
      // Include the adjacent shortcut so the popup never covers it.
      const anchor = trailingAction
        ? source.current.parentElement
        : source.current;
      const sourceRect = (anchor ?? source.current).getBoundingClientRect();
      const menuRect = menu.current.getBoundingClientRect();
      const placement = submenuPlacement(
        sourceRect,
        menuRect,
        window.innerWidth,
        window.innerHeight,
      );
      menu.current.style.left = placement.left + "px";
      menu.current.style.top = placement.top + "px";
      geometry.current = {
        source: sourceRect,
        menu: {
          left: placement.left,
          right: placement.left + menuRect.right - menuRect.left,
          top: placement.top,
          bottom: placement.top + menuRect.bottom - menuRect.top,
        },
        rowHeight: readMetric("--menu-item-height", source.current),
      };
    }
    reposition.current = position;
    position();
    const observer = new ResizeObserver(position);
    if (menu.current) observer.observe(menu.current);
    if (source.current) observer.observe(source.current);
    function move(event: PointerEvent) {
      if (!pointer.current || !source.current || !menu.current) return;
      if (hasModal()) return;
      const point = { x: event.clientX, y: event.clientY };
      const target =
        event.target instanceof Element
          ? event.target.closest(
              "button, a, input, select, textarea, [role=menuitem]",
            )
          : null;
      if ((!clickOnly && target && !contains(target)) || !protects(point))
        close();
    }
    function leave(event: PointerEvent) {
      if (event.relatedTarget === null && pointer.current && !hasModal())
        close();
    }
    function outside(event: PointerEvent) {
      const target = event.target as Node;
      if (!contains(target) && !hasModal()) close();
    }
    function escape(event: KeyboardEvent) {
      // Hover leaves focus in the search field. Dismiss only the deepest
      // submenu before the parent dialog handles the same key.
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        childrenGroup.current ||
        hasModal()
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      const restore =
        event.target instanceof Node && menu.current?.contains(event.target);
      close();
      if (restore) source.current?.focus();
    }
    window.addEventListener("keydown", escape, true);
    window.addEventListener("pointerdown", outside);
    window.addEventListener("pointerout", leave);
    window.addEventListener("pointermove", move);
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
      observer.disconnect();
      reposition.current = null;
      geometry.current = undefined;
      if (focusFrame.current !== undefined)
        cancelAnimationFrame(focusFrame.current);
      if (group?.current?.id === id.current) group.current = null;
      window.removeEventListener("keydown", escape, true);
      window.removeEventListener("pointerdown", outside);
      window.removeEventListener("pointerout", leave);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, [open]);
  function contains(node: Node | null): boolean {
    return (
      !!node &&
      (!!source.current?.contains(node) ||
        !!menu.current?.contains(node) ||
        !!childrenGroup.current?.contains(node))
    );
  }
  function hasModal(): boolean {
    return (
      !!menu.current?.querySelector(
        'dialog[open],[role="menu"].attached-dropdown',
      ) || !!childrenGroup.current?.hasModal()
    );
  }
  function protects(point: Point) {
    const bounds = geometry.current;
    if (!bounds) return false;
    return (
      inSubmenuRegion(point, bounds.source, bounds.menu, bounds.rowHeight) ||
      !!childrenGroup.current?.protects(point)
    );
  }

  function show(fromPointer: boolean) {
    const active = group?.current;
    // Real interactive rows take priority when logical hit areas overlap.
    if (active && active.id !== id.current) active.close();
    pointer.current = fromPointer;
    portalHost.current =
      source.current?.closest("dialog[open]") ?? document.body;
    if (group)
      group.current = { id: id.current, close, protects, contains, hasModal };
    setOpen(true);
  }
  return (
    <>
      <button
        ref={source}
        className={["menu-row", className].filter(Boolean).join(" ")}
        data-hint={summary ? label + " · " + summary : label}
        aria-controls={open ? menuId : undefined}
        aria-label={label}
        aria-haspopup="true"
        aria-expanded={open}
        onBlur={(event) => {
          if (open && !pointer.current && !contains(event.relatedTarget))
            close();
        }}
        onPointerEnter={clickOnly ? undefined : () => show(true)}
        onClick={(event) =>
          clickOnly && open ? close() : show(event.detail > 0)
        }
        onKeyDown={(event) => {
          pointer.current = false;
          if (event.key === "ArrowRight" || event.key === "ArrowDown") {
            event.preventDefault();
            show(false);
            focusFrame.current = requestAnimationFrame(() => {
              const panel = menu.current;
              (
                panel?.querySelector<HTMLElement>(
                  "input:enabled, button:enabled:not([data-scroll-jump])",
                ) ?? panel
              )?.focus();
            });
          }
        }}
      >
        <strong className="menu-text" data-hint={label}>
          {displayLabel ?? label.split("/").pop()}
        </strong>
        {summary && (
          <span className="menu-text submenu-summary" data-hint={summary}>
            {summary}
          </span>
        )}
        {!trailingAction && <span aria-hidden="true">›</span>}
      </button>
      {trailingAction}
      {open &&
        portalHost.current &&
        createPortal(
          <div
            ref={menu}
            id={menuId}
            className="side-submenu"
            role="region"
            tabIndex={-1}
            aria-label={label}
            onBlur={(event) => {
              if (!pointer.current && !contains(event.relatedTarget)) close();
            }}
            onKeyDown={(event) => {
              pointer.current = false;
              if (
                event.key === "ArrowLeft" &&
                !(event.target instanceof HTMLInputElement)
              ) {
                if (
                  (event.target as HTMLElement).closest("dialog") !==
                  menu.current?.closest("dialog")
                )
                  return;
                event.preventDefault();
                event.stopPropagation();
                close();
                source.current?.focus();
              }
            }}
          >
            <SubmenuContext.Provider value={childrenGroup}>
              {children}
            </SubmenuContext.Provider>
          </div>,
          portalHost.current,
        )}
    </>
  );
}
