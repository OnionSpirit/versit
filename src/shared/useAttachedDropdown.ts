import { readMetric } from "../theme/metrics";
import { useLayoutEffect, type RefObject } from "react";

// Keep the panel's border directly under the join. If the preferred edge
// would leave the window, try the other edge before using two shoulders.
export function useAttachedDropdown(
  open: boolean,
  trigger: RefObject<HTMLElement | null>,
  panel: RefObject<HTMLElement | null>,
  align: "left" | "right",
  direction: "down" | "up" = "down",
) {
  useLayoutEffect(() => {
    const button = trigger.current;
    const popup = panel.current;
    if (!open || !button || !popup) return;
    const up = direction === "up";
    popup.toggleAttribute("data-drop-up", up);
    button.toggleAttribute("data-drop-up", up);
    const place = () => {
      const rect = button.getBoundingClientRect();
      const gap = readMetric("--space-8", button);
      const offset = (up ? innerHeight - rect.top : rect.bottom) - 1;
      popup.style[up ? "bottom" : "top"] = offset + "px";
      popup.style.setProperty(
        "--dropdown-height",
        Math.max(0, innerHeight - offset - gap) + "px",
      );
      popup.style.setProperty("--trigger-width", rect.width + "px");
      const width = popup.offsetWidth;
      const margin = Math.max(
        0,
        Math.min(gap, rect.left, innerWidth - rect.right),
      );
      const limit = innerWidth - margin - width;
      const edges = [rect.left, rect.right - width];
      if (align === "right") edges.reverse();
      const left =
        edges.find((x) => x >= margin && x <= limit) ??
        Math.max(margin, Math.min(limit, edges[0]));
      popup.style.left = left + "px";
      popup.style.setProperty("--trigger-x", rect.left - left + "px");
      popup.toggleAttribute("data-flush-left", Math.abs(rect.left - left) < 1);
      popup.toggleAttribute(
        "data-flush-right",
        Math.abs(left + width - rect.right) < 1,
      );
    };
    place();
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    observer?.observe(button);
    observer?.observe(popup);
    if (button.parentElement) observer?.observe(button.parentElement);
    const header = button.closest("header");
    if (header) observer?.observe(header);
    header?.addEventListener("transitionend", place);
    header?.addEventListener("animationend", place);
    window.addEventListener("resize", place);
    return () => {
      button.removeAttribute("data-drop-up");
      observer?.disconnect();
      header?.removeEventListener("transitionend", place);
      header?.removeEventListener("animationend", place);
      window.removeEventListener("resize", place);
    };
  }, [open, trigger, panel, align, direction]);
}
