import { useEffect, useLayoutEffect, useRef } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import type { LogColumn } from "./LogView";

type Drag = {
  name: LogColumn;
  pointer: number;
  node: HTMLElement;
  heading: HTMLElement;
  startX: number;
  desiredLeft: number;
  offset: number;
  moved: boolean;
  previous: Map<HTMLElement, number> | null;
  detach: () => void;
};

/** Drag only the keyed labels; resize grips remain independent siblings. */
export function useColumnDrag(
  names: readonly LogColumn[],
  reorder: (source: LogColumn, target: LogColumn) => void,
) {
  const drag = useRef<Drag | null>(null);
  const latest = useRef({ names, reorder });
  const animations = useRef(new Map<HTMLElement, Animation>());
  useLayoutEffect(() => {
    latest.current = { names, reorder };
    const current = drag.current;
    if (!current?.moved) return;
    if (!names.includes(current.name) || !current.node.isConnected) {
      finish();
      return;
    }
    const previous = current.previous;
    current.previous = null;
    if (previous) {
      for (const [node, left] of previous) {
        if (node !== current.node && node.isConnected)
          animate(node, left - node.getBoundingClientRect().left);
      }
    }
    follow(current);
  });

  function reducedMotion() {
    return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  }
  function animate(node: HTMLElement, offset: number) {
    animations.current.get(node)?.cancel();
    animations.current.delete(node);
    if (!offset || reducedMotion()) return;
    const animation = node.animate?.(
      [
        { transform: `translateX(${offset}px)` },
        { transform: "translateX(0)" },
      ],
      { duration: 140, easing: "ease-out" },
    );
    if (animation) animations.current.set(node, animation);
  }
  function follow(current: Drag) {
    const left = current.node.getBoundingClientRect().left - current.offset;
    current.offset = current.desiredLeft - left;
    current.node.style.transform = `translateX(${current.offset}px)`;
  }
  function finish(settle = true) {
    const current = drag.current;
    if (!current) return;
    drag.current = null;
    current.detach();
    current.node.style.transform = "";
    delete current.node.dataset.columnDragging;
    if (settle && current.moved) animate(current.node, current.offset);
    if (current.heading.hasPointerCapture?.(current.pointer))
      current.heading.releasePointerCapture?.(current.pointer);
  }
  useEffect(
    () => () => {
      finish(false);
      for (const animation of animations.current.values()) animation.cancel();
      animations.current.clear();
    },
    [],
  );

  function start(name: LogColumn, event: ReactPointerEvent<HTMLSpanElement>) {
    if (
      names.length < 2 ||
      event.button !== 0 ||
      event.isPrimary === false ||
      drag.current
    )
      return;
    const node = event.currentTarget;
    const heading = node.parentElement;
    if (!heading?.classList.contains("log-column-heading")) return;
    const labels = Array.from(heading.children).filter(
      (child): child is HTMLElement =>
        child instanceof HTMLElement &&
        child.classList.contains("log-column-name"),
    );
    for (const animation of animations.current.values()) animation.cancel();
    animations.current.clear();
    // Freeze hit regions before any transform or reorder. Animated neighbors
    // must not change the destination under a stationary pointer.
    const edges = labels.map((label) => label.getBoundingClientRect().right);
    const left = node.getBoundingClientRect().left;
    const viewport = heading.closest<HTMLElement>(".log-columns");
    const initialScroll = viewport?.scrollLeft ?? 0;
    // Freeze the range as well: a translated label can expand scrollWidth.
    const maxScroll = viewport
      ? Math.max(0, viewport.scrollWidth - viewport.clientWidth)
      : 0;
    let pointerX = event.clientX;
    let frame = 0;
    let previousTime = 0;
    const current: Drag = {
      name,
      pointer: event.pointerId,
      node,
      heading,
      startX: event.clientX,
      desiredLeft: left,
      offset: 0,
      moved: false,
      previous: null,
      detach: () => {
        if (frame) cancelAnimationFrame(frame);
        viewport?.removeEventListener("scroll", update);
        document.removeEventListener("pointermove", move);
        document.removeEventListener("pointerup", end);
        document.removeEventListener("pointercancel", end);
        heading.removeEventListener("lostpointercapture", end);
      },
    };
    function move(moveEvent: PointerEvent) {
      if (drag.current !== current || moveEvent.pointerId !== current.pointer)
        return;
      const delta = moveEvent.clientX - current.startX;
      if (!current.moved && Math.abs(delta) < 4) return;
      if (moveEvent.cancelable) moveEvent.preventDefault();
      current.moved = true;
      node.dataset.columnDragging = "true";
      pointerX = moveEvent.clientX;
      update();
      schedule();
    }
    function update() {
      if (drag.current !== current || !current.moved) return;
      const bounds = heading!.getBoundingClientRect();
      current.desiredLeft = Math.max(
        bounds.left,
        Math.min(
          bounds.right - node.getBoundingClientRect().width,
          left + pointerX - current.startX,
        ),
      );
      follow(current);
      // The initial hit regions are in viewport coordinates. Convert the
      // pointer back into that coordinate space after scrolling the content.
      const hitX = pointerX + (viewport?.scrollLeft ?? 0) - initialScroll;
      const index = edges.findIndex(
        (right, index) => hitX < right || index === edges.length - 1,
      );
      const order = latest.current.names;
      const target = order[index];
      if (!target || order.indexOf(name) === index) return;
      current.previous = new Map(
        labels.map((label) => [label, label.getBoundingClientRect().left]),
      );
      for (const animation of animations.current.values()) animation.cancel();
      animations.current.clear();
      latest.current.reorder(name, target);
    }
    function velocity() {
      if (!viewport || !maxScroll) return 0;
      const bounds = viewport.getBoundingClientRect();
      const edge = Math.min(32, bounds.width / 3);
      if (!edge) return 0;
      if (pointerX < bounds.left + edge && viewport.scrollLeft > 0)
        return -Math.min(1, (bounds.left + edge - pointerX) / edge);
      if (pointerX > bounds.right - edge && viewport.scrollLeft < maxScroll)
        return Math.min(1, (pointerX - bounds.right + edge) / edge);
      return 0;
    }
    function schedule() {
      if (!frame && velocity()) frame = requestAnimationFrame(scroll);
    }
    function scroll(time: number) {
      frame = 0;
      if (drag.current !== current || !viewport) return;
      const speed = velocity();
      if (!speed) {
        previousTime = 0;
        return;
      }
      const elapsed = previousTime ? Math.min(32, time - previousTime) : 16;
      previousTime = time;
      viewport.scrollLeft = Math.max(
        0,
        Math.min(maxScroll, viewport.scrollLeft + speed * elapsed),
      );
      update();
      schedule();
    }
    function end(endEvent: PointerEvent) {
      if (endEvent.pointerId === current.pointer) finish();
    }
    drag.current = current;
    // Capture on the heading: React may move the source DOM node during reorder.
    heading.setPointerCapture?.(event.pointerId);
    document.addEventListener("pointermove", move, { passive: false });
    document.addEventListener("pointerup", end);
    document.addEventListener("pointercancel", end);
    heading.addEventListener("lostpointercapture", end);
    viewport?.addEventListener("scroll", update);
  }

  return (name: LogColumn) => ({
    "data-column-name": name,
    onPointerDown: (event: ReactPointerEvent<HTMLSpanElement>) =>
      start(name, event),
  });
}
