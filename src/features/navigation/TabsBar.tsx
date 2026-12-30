import type * as UI from "@ui/bindings";
import { RepositoryLabel } from "../../shared/ScrollingLabel";
import { FooterTabShape } from "./FooterTabShape";
import { observe, afterLayout, viewRef, viewState } from "@ui/bindings";
import {
  ArrowLeftToLine,
  Check,
  ExternalLink,
  PanelsTopLeft,
  X,
} from "@ui/icons";
import { isRepositoryTab } from "../../repositoryView";
import { tabDock, undocked } from "./tabDock";
import type { Tab } from "../../tabs";
import { Tooltip } from "../../shared/Tooltip";
import { useAttachedDropdown } from "../../shared/useAttachedDropdown";
import "../../shared/menu.css";
import "./tabs-bar.css";

type Props = {
  leading?: UI.View;
  tabs: Tab[];
  active: string;
  detached: string[];
  busy: boolean;
  pathFor: (tab: Tab) => string;
  branchFor?: (tab: Tab) => string | undefined;
  canClose: (tab: Tab) => boolean;
  onOpen: (tab: Tab) => void;
  onClose: (tab: Tab) => void;
  onDetach: (tab: Tab) => void;
  onReorder: (ids: string[]) => void;
};

export function TabsBar({
  leading,
  tabs,
  active,
  detached,
  busy,
  pathFor,
  branchFor,
  canClose,
  onOpen,
  onClose,
  onDetach,
  onReorder,
}: Props) {
  const [dock, setDock] = viewState(undocked);
  const [idleEnd, setIdleEnd] = viewState<number | null>(null);
  const attached = tabs.filter((tab) => !detached.includes(tab.id));
  const selected = attached.findIndex((tab) => tab.id === active);
  const away = tabs.filter((tab) => detached.includes(tab.id));
  const [menuOpen, setMenuOpen] = viewState(false);
  const [visible, setVisible] = viewState<string[]>([]);
  const [scrolled, setScrolled] = viewState(false);
  const [overflow, setOverflow] = viewState(false);
  const [sliding, setSliding] = viewState<string | null>(null);
  const [offset, setOffset] = viewState(0);
  const scroll = viewRef<HTMLDivElement>(null);
  const menu = viewRef<HTMLDivElement>(null);
  const trigger = viewRef<HTMLButtonElement>(null);
  useAttachedDropdown(menuOpen && overflow, trigger, menu, "right", "up");
  function containsMenuTarget(node: Node) {
    return menu.current?.contains(node) || trigger.current?.contains(node);
  }
  const drag = viewRef<{
    id: string;
    pointer: number;
    x: number;
    latestX: number;
    left: number;
    moved: boolean;
  } | null>(null);
  const suppressClick = viewRef(false);
  const menuDrag = viewRef<{
    id: string;
    pointer: number;
    y: number;
    moved: boolean;
  } | null>(null);
  const slots = viewRef(new Map<string, number>());
  const tabKey = tabs.map((tab) => tab.id).join("|");
  function measureDock() {
    const bar = scroll.current?.parentElement;
    const node = bar?.querySelector(".project-tab.active");
    const frame = bar?.getBoundingClientRect();
    const next =
      frame && node ? tabDock(frame, node.getBoundingClientRect()) : undocked;
    const last = scroll.current?.lastElementChild;
    const end =
      frame && last && last !== node
        ? tabDock(frame, last.getBoundingClientRect()).right
        : null;
    setIdleEnd(end);
    setDock((prev) =>
      prev.left === next.left && prev.right === next.right ? prev : next,
    );
  }
  afterLayout(() => {
    measureDock();
    const viewport = scroll.current;
    if (!viewport?.getAnimations) return;
    let frame = 0;
    const follow = () => {
      measureDock();
      if (
        viewport
          .getAnimations({ subtree: true })
          .some(
            (a) =>
              a.playState === "running" &&
              a.effect?.getTiming().iterations !== Infinity,
          )
      )
        frame = requestAnimationFrame(follow);
    };
    frame = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(frame);
  }, [active, tabKey, offset, sliding, overflow]);
  function measure() {
    measureDock();
    const viewport = scroll.current;
    if (!viewport) return;
    const bounds = viewport.getBoundingClientRect();
    const ids = Array.from(
      viewport.querySelectorAll<HTMLElement>(".project-tab"),
    )
      .filter((node) => {
        const rect = node.getBoundingClientRect();
        return rect.right > bounds.left + 1 && rect.left < bounds.right - 1;
      })
      .map((node) => node.dataset.tabId!);
    setVisible((previous) =>
      previous.join("|") === ids.join("|") ? previous : ids,
    );
    const controls =
      viewport.parentElement?.querySelector<HTMLElement>(".tabs-bar-controls");
    const gap = controls
      ? parseFloat(getComputedStyle(viewport.parentElement!).columnGap) || 0
      : 0;
    const available = viewport.clientWidth + (controls?.offsetWidth ?? 0) + gap;
    // A translated tab can temporarily expand the scrollable rectangle.
    if (drag.current?.moved) return;
    const overflowing = viewport.scrollWidth > available + 1;
    setScrolled(viewport.scrollLeft > 1);
    setOverflow(overflowing);
    if (!overflowing) setMenuOpen(false);
  }
  afterLayout(() => {
    measure();
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(measure);
    if (scroll.current) {
      observer?.observe(scroll.current);
      scroll.current
        .querySelectorAll(".project-tab")
        .forEach((node) => observer?.observe(node));
    }
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [tabKey, detached.join("|")]);
  afterLayout(() => {
    const target = Array.from(
      scroll.current?.querySelectorAll<HTMLElement>(".project-tab") ?? [],
    ).find((node) => node.dataset.tabId === active);
    if (!drag.current?.moved)
      target?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    measure();
  }, [active, tabKey, sliding]);
  afterLayout(() => {
    const current = drag.current,
      viewport = scroll.current;
    if (!current?.moved || !viewport) return;
    const nodes = Array.from(
      viewport.querySelectorAll<HTMLElement>(".project-tab"),
    );
    const node = nodes.find((node) => node.dataset.tabId === current.id);
    // Animate siblings from their previous slots. Use layout coordinates for
    // hit-testing so the transition cannot trigger a second reorder.
    if (!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      for (const sibling of nodes) {
        const previous = slots.current.get(sibling.dataset.tabId!);
        if (
          sibling === node ||
          previous === undefined ||
          previous === sibling.offsetLeft
        )
          continue;
        sibling.animate?.(
          [
            {
              transform:
                "translateX(" + (previous - sibling.offsetLeft) + "px)",
            },
            { transform: "translateX(0)" },
          ],
          { duration: 140, easing: "ease-out" },
        );
      }
    }
    slots.current.clear();
    if (!node) return;
    setOffset(
      slideOffset(node, viewport, current.left + current.latestX - current.x),
    );
  }, [tabKey]);
  observe(() => {
    const viewport = scroll.current;
    function wheel(event: WheelEvent) {
      if (
        !viewport ||
        viewport.scrollWidth <= viewport.clientWidth ||
        event.ctrlKey
      )
        return;
      event.preventDefault();
      viewport.scrollLeft +=
        Math.abs(event.deltaX) > Math.abs(event.deltaY)
          ? event.deltaX
          : event.deltaY;
      measure();
    }
    viewport?.addEventListener("wheel", wheel, { passive: false });
    return () => viewport?.removeEventListener("wheel", wheel);
  }, []);
  observe(() => {
    if (!menuOpen) return;
    menu.current
      ?.querySelector<HTMLButtonElement>("button:not([data-scroll-jump])")
      ?.focus();
    function outside(event: PointerEvent) {
      if (!containsMenuTarget(event.target as Node)) setMenuOpen(false);
    }
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [menuOpen]);
  function reveal(tab: Tab) {
    const node = Array.from(
      scroll.current?.querySelectorAll<HTMLElement>(".project-tab") ?? [],
    ).find((item) => item.dataset.tabId === tab.id);
    node?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    onOpen(tab);
    measure();
  }
  function closeMenu() {
    setMenuOpen(false);
    trigger.current?.focus();
  }
  function reorder(source: string, target: string) {
    if (busy || source === target) return;
    const ids = attached.map((tab) => tab.id);
    const oldIndex = ids.indexOf(source),
      newIndex = ids.indexOf(target);
    if (oldIndex < 0 || newIndex < 0) return;
    ids.splice(oldIndex, 1);
    ids.splice(newIndex, 0, source);
    onReorder(ids);
  }
  function finishDrag(event: UI.PointerEvent) {
    const current = drag.current;
    if (!current || event.pointerId !== current.pointer) return;
    suppressClick.current = current.moved;
    if (current.moved)
      window.setTimeout(() => {
        suppressClick.current = false;
      }, 0);
    drag.current = null;
    setSliding(null);
    setOffset(0);
  }
  function slideOffset(node: HTMLElement, viewport: HTMLElement, left: number) {
    const bounds = viewport.getBoundingClientRect();
    const tab = node.getBoundingClientRect();
    const clamped = Math.max(
      bounds.left,
      Math.min(bounds.right - tab.width, left),
    );
    return clamped - (tab.left - offset);
  }
  function slide(event: UI.PointerEvent<HTMLDivElement>) {
    const current = drag.current,
      viewport = scroll.current;
    if (!current || !viewport || event.pointerId !== current.pointer) return;
    current.latestX = event.clientX;
    const delta = event.clientX - current.x;
    if (!current.moved && Math.abs(delta) < 5) return;
    if (!current.moved)
      event.currentTarget.setPointerCapture?.(event.pointerId);
    current.moved = true;
    setSliding(current.id);
    const bounds = viewport.getBoundingClientRect();
    if (event.clientX < bounds.left + 30) viewport.scrollLeft -= 18;
    if (event.clientX > bounds.right - 30) viewport.scrollLeft += 18;
    const nodes = Array.from(
      viewport.querySelectorAll<HTMLElement>(".project-tab"),
    );
    const self = nodes.find((node) => node.dataset.tabId === current.id);
    if (!self) return;
    const target = nodes.find((node) => {
      if (node === self) return false;
      const rect = node.getBoundingClientRect();
      const left =
        node.offsetParent === viewport
          ? bounds.left + node.offsetLeft - viewport.scrollLeft
          : rect.left;
      return event.clientX >= left && event.clientX <= left + rect.width;
    });
    if (target) {
      slots.current = new Map(
        nodes.map((node) => [node.dataset.tabId!, node.offsetLeft]),
      );
      reorder(current.id, target.dataset.tabId!);
    }
    setOffset(slideOffset(self, viewport, current.left + delta));
    measure();
  }
  function slideMenu(event: UI.PointerEvent<HTMLDivElement>) {
    const from = menuDrag.current;
    if (
      !from ||
      event.pointerId !== from.pointer ||
      (!from.moved && Math.abs(event.clientY - from.y) < 5)
    )
      return;
    if (!from.moved) event.currentTarget.setPointerCapture?.(event.pointerId);
    from.moved = true;
    const rect = event.currentTarget.getBoundingClientRect();
    if (event.clientY < rect.top + 24) event.currentTarget.scrollTop -= 16;
    if (event.clientY > rect.bottom - 24) event.currentTarget.scrollTop += 16;
    const target = document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLElement>("[role=menuitem][data-tab-id]");
    if (target?.dataset.tabId && event.currentTarget.contains(target))
      reorder(from.id, target.dataset.tabId);
  }
  function finishMenuDrag() {
    const moved = menuDrag.current?.moved;
    menuDrag.current = null;
    if (moved) {
      suppressClick.current = true;
      window.setTimeout(() => {
        suppressClick.current = false;
      }, 0);
    }
  }
  function slideProps(tab: Tab) {
    return {
      onPointerDown: (event: UI.PointerEvent<HTMLDivElement>) => {
        suppressClick.current = false;
        const button = (event.target as Element).closest("button.activate-tab");
        if (busy || event.button !== 0 || !button) return;
        button.setPointerCapture?.(event.pointerId);
        drag.current = {
          id: tab.id,
          pointer: event.pointerId,
          x: event.clientX,
          latestX: event.clientX,
          left: event.currentTarget.getBoundingClientRect().left,
          moved: false,
        };
      },
    };
  }
  return (
    <div
      className="tabs-bar attached-strip"
      data-dock-left={dock.left !== null || undefined}
      data-dock-right={dock.right !== null || undefined}
    >
      {leading}
      <div
        className="tab-strip"
        ref={scroll}
        aria-label="Repository tabs"
        onScroll={measure}
        onPointerMove={slide}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onLostPointerCapture={(event) => {
          if (!event.currentTarget.hasPointerCapture?.(event.pointerId))
            finishDrag(event);
        }}
      >
        {attached.map((tab, index) => {
          const root = isRepositoryTab(tab) && tab.repoId === tab.projectId;
          const branch = tab.kind === "log" ? branchFor?.(tab) : undefined;
          return (
            <div
              key={tab.id}
              data-tab-id={tab.id}
              data-kind={tab.kind}
              data-repo={tab.repoId}
              data-root={root || undefined}
              className={
                "project-tab attached-tab " +
                (tab.id === active ? "active " : "") +
                (sliding === tab.id ? "sliding" : "")
              }
              style={
                sliding === tab.id
                  ? { transform: "translateX(" + offset + "px)" }
                  : undefined
              }
              {...slideProps(tab)}
              onClickCapture={(event) => {
                if (suppressClick.current) {
                  event.preventDefault();
                  event.stopPropagation();
                  suppressClick.current = false;
                }
              }}
              onKeyDown={(event) => {
                if (
                  event.altKey &&
                  event.shiftKey &&
                  ["ArrowLeft", "ArrowRight"].includes(event.key)
                ) {
                  event.preventDefault();
                  const index = attached.findIndex(
                    (item) => item.id === tab.id,
                  );
                  const target =
                    attached[index + (event.key === "ArrowLeft" ? -1 : 1)];
                  if (target) reorder(tab.id, target.id);
                }
              }}
            >
              {!root && (
                <button
                  className="detach"
                  aria-label={"Detach " + tab.title}
                  disabled={busy}
                  onClick={() => onDetach(tab)}
                >
                  <ExternalLink size={13} />
                </button>
              )}
              <button
                className="activate-tab"
                aria-description={pathFor(tab)}
                aria-pressed={tab.id === active}
                onClick={() => onOpen(tab)}
              >
                <FooterTabShape
                  dock={
                    index === selected
                      ? dock
                      : index === attached.length - 1
                        ? { left: null, right: idleEnd }
                        : undocked
                  }
                  index={index}
                  selected={selected}
                  last={index === attached.length - 1}
                />
                <RepositoryLabel name={tab.title} branch={branch} tab />
              </button>
              {!root && canClose(tab) && (
                <button
                  className="close-tab"
                  aria-label={"Close " + tab.title}
                  disabled={busy}
                  onClick={() => onClose(tab)}
                >
                  <X size={14} />
                </button>
              )}
            </div>
          );
        })}
      </div>
      {overflow && (
        <div className="tabs-bar-controls">
          {scrolled && (
            <Tooltip label="Return to start">
              <button
                aria-label="Return to start"
                onClick={() => {
                  if (scroll.current) scroll.current.scrollLeft = 0;
                  trigger.current?.focus({ preventScroll: true });
                  measure();
                }}
              >
                <ArrowLeftToLine size={17} />
              </button>
            </Tooltip>
          )}
          <Tooltip label="Tabs menu" inline>
            <button
              ref={trigger}
              className="tabs-menu-trigger attached-trigger"
              aria-label="Tabs menu"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((value) => !value)}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown") {
                  event.preventDefault();
                  setMenuOpen(true);
                }
              }}
            >
              <PanelsTopLeft size={18} />
            </button>
          </Tooltip>
        </div>
      )}
      {menuOpen && overflow && (
        <div
          ref={menu}
          className="tabs-menu attached-dropdown"
          role="menu"
          aria-label="Tabs"
          onBlur={(event) => {
            if (
              event.relatedTarget &&
              !containsMenuTarget(event.relatedTarget as Node)
            )
              setMenuOpen(false);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              closeMenu();
            }
            const buttons = Array.from(
              menu.current?.querySelectorAll<HTMLButtonElement>(
                "button:enabled:not([data-scroll-jump])",
              ) ?? [],
            );
            const index = buttons.indexOf(
              document.activeElement as HTMLButtonElement,
            );
            if (
              event.altKey &&
              event.shiftKey &&
              ["ArrowUp", "ArrowDown"].includes(event.key)
            ) {
              event.preventDefault();
              const source = buttons[index]?.dataset.tabId;
              const order = attached.map((tab) => tab.id);
              const current = source ? order.indexOf(source) : -1;
              const target =
                order[current + (event.key === "ArrowUp" ? -1 : 1)];
              if (source && target) reorder(source, target);
            } else if (
              ["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)
            ) {
              event.preventDefault();
              const next =
                event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? buttons.length - 1
                    : (index +
                        (event.key === "ArrowDown" ? 1 : -1) +
                        buttons.length) %
                      buttons.length;
              buttons[next]?.focus();
            }
          }}
        >
          <span className="attached-join" aria-hidden="true" />
          <div
            className="tabs-menu-scroll"
            onPointerMove={slideMenu}
            onPointerUp={finishMenuDrag}
            onPointerCancel={finishMenuDrag}
            onLostPointerCapture={(event) => {
              if (!event.currentTarget.hasPointerCapture?.(event.pointerId))
                finishMenuDrag();
            }}
          >
            {attached.map((tab, index) => (
              <div key={tab.id}>
                {index > 0 &&
                  visible.includes(attached[index - 1].id) !==
                    visible.includes(tab.id) && <div role="separator" />}
                <button
                  role="menuitem"
                  onPointerDown={(event) => {
                    if (busy || event.button !== 0) return;
                    event.currentTarget.setPointerCapture?.(event.pointerId);
                    menuDrag.current = {
                      id: tab.id,
                      pointer: event.pointerId,
                      y: event.clientY,
                      moved: false,
                    };
                  }}
                  className="menu-row"
                  aria-label={tab.title + " · " + pathFor(tab)}
                  data-tab-id={tab.id}
                  data-hint={pathFor(tab)}
                  aria-current={tab.id === active ? "page" : undefined}
                  onClick={() => {
                    if (suppressClick.current) return;
                    closeMenu();
                    reveal(tab);
                  }}
                >
                  <span className="menu-state" aria-hidden="true">
                    {tab.id === active && <Check size={14} />}
                  </span>
                  <span className="menu-text">{tab.title}</span>
                  <small className="menu-text">
                    {visible.includes(tab.id) ? "Visible" : ""}
                  </small>
                </button>
              </div>
            ))}
            {away.length > 0 && (
              <>
                <div role="separator" />
                <p className="tabs-menu-heading">Detached</p>
                {away.map((tab) => (
                  <button
                    key={tab.id}
                    role="menuitem"
                    className="away menu-row"
                    aria-label={tab.title + " · " + pathFor(tab)}
                    data-hint={pathFor(tab)}
                    onClick={() => {
                      closeMenu();
                      onOpen(tab);
                    }}
                  >
                    <span className="menu-state" aria-hidden="true">
                      <ExternalLink size={14} />
                    </span>
                    <span className="menu-text">{tab.title}</span>
                    <small className="menu-text">Window</small>
                  </button>
                ))}
              </>
            )}
            {!tabs.length && <p className="tabs-menu-heading">No tabs</p>}
          </div>
        </div>
      )}
    </div>
  );
}
