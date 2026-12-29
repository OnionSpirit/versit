import {
  cloneElement,
  useId,
  useEffect,
  useLayoutEffect,
  useState,
  type HTMLAttributes,
  type ReactElement,
} from "react";
import { placeCallout } from "./callout";
import "./tooltip.css";

type Props = {
  label: string;
  inline?: boolean;
  children: ReactElement<HTMLAttributes<HTMLElement>>;
};

// A hint only extends the direct actions of a toolbar. Nested menus,
// file rows and other controls always get a passive callout.
function extensionBar(active: HTMLElement, source: HTMLElement) {
  const parent = active.parentElement;
  return parent?.dataset.hintBar === "rail" &&
    source.matches(
      'button:enabled:not([aria-disabled="true"], [aria-busy="true"])',
    )
    ? parent
    : null;
}

function place(source: HTMLElement, popup: HTMLElement, bar: HTMLElement) {
  const target = source.getBoundingClientRect();

  const bounds = bar.getBoundingClientRect();
  const pad = parseFloat(getComputedStyle(bar).paddingTop);
  popup.toggleAttribute(
    "data-flush-top",
    Math.abs(target.top - bounds.top - pad) < 1,
  );
  popup.toggleAttribute(
    "data-flush-bottom",
    Math.abs(bounds.bottom - target.bottom - pad) < 1,
  );
  const leftRoom = target.left,
    rightRoom = innerWidth - target.right;
  popup.style.setProperty(
    "--available-width",
    Math.max(leftRoom, rightRoom) + "px",
  );
  popup.style.setProperty(
    "--source-height",
    Math.min(target.height, 48) + "px",
  );
  const { width, height } = popup.getBoundingClientRect();
  const side = rightRoom >= width || rightRoom >= leftRoom ? "right" : "left";
  const x = side === "right" ? target.right : target.left - width;
  popup.style.left = Math.max(0, Math.min(x, innerWidth - width)) + "px";
  popup.style.top =
    Math.max(
      0,
      Math.min(target.top + (target.height - height) / 2, innerHeight - height),
    ) + "px";
  popup.dataset.side = side;
  source.dataset.extension = side;
}

export function Tooltip({ label, children, inline }: Props) {
  return inline ? (
    cloneElement(children, {
      "data-hint": label,
    } as HTMLAttributes<HTMLElement>)
  ) : (
    <span className="tooltip-source" data-hint={label}>
      {children}
    </span>
  );
}

const openMenuTrigger = '[aria-haspopup][aria-expanded="true"]';

function owner(target: EventTarget | null) {
  return target instanceof Element
    ? target.closest<HTMLElement>("[data-hint]")
    : null;
}

// A single delegated layer also serves virtualized rows and text without
// inserting wrappers into tables, trees or tab layouts.
export function HintLayer() {
  const id = useId();
  const [active, setActive] = useState<HTMLElement | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let current: HTMLElement | null = null;
    let pressed = false;
    const dismiss = () => {
      if (!current) return;
      clearTimeout(timer);
      current = null;
      setActive(null);
    };
    const enter = (event: PointerEvent | FocusEvent) => {
      const element = owner(event.target);
      if (
        !element ||
        (event.type === "pointerover" && element === owner(event.relatedTarget))
      )
        return;
      if (event.type === "focusin" && pressed && element === current) return;
      dismiss();
      if (element.closest(openMenuTrigger) || !element.dataset.hint) return;
      if (event.type === "focusin" && pressed) return;
      current = element;
      if (event.type === "focusin") setActive(element);
      else
        timer = setTimeout(() => {
          if (element.isConnected && !element.closest(openMenuTrigger))
            setActive(element);
        }, 700);
    };
    const leave = (event: PointerEvent | FocusEvent) => {
      if (
        current &&
        owner(event.target) === current &&
        owner(event.relatedTarget) !== current
      )
        dismiss();
    };
    const down = (event: PointerEvent) => {
      pressed = true;
      // The label must survive through pointerup for native activation.
      if (!(
        event.target instanceof Element &&
        event.target.closest(".versit-tooltip.is-extension")
      ))
        dismiss();
    };
    const up = () => {
      pressed = false;
    };
    const key = (event: KeyboardEvent) => {
      up();
      if (event.key === "Escape") dismiss();
    };
    const blur = () => {
      up();
      dismiss();
    };
    const controller = new AbortController();
    const options = { capture: true, signal: controller.signal };
    document.addEventListener("pointerover", enter, options);
    document.addEventListener("pointerout", leave, options);
    document.addEventListener("focusin", enter, options);
    document.addEventListener("focusout", leave, options);
    document.addEventListener("pointerdown", down, options);
    document.addEventListener("pointerup", up, options);
    document.addEventListener("pointercancel", up, options);
    // Let the button receive the bubbling click before removing its child.
    document.addEventListener("click", dismiss, { signal: controller.signal });
    window.addEventListener("keydown", key, options);
    window.addEventListener("blur", blur, { signal: controller.signal });
    window.addEventListener("scroll", dismiss, options);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, []);
  useLayoutEffect(() => {
    if (!active?.isConnected || active.closest("[hidden]")) return;
    const source = active.matches(".tooltip-source")
      ? (active.querySelector<HTMLElement>("button") ?? active)
      : active;
    const extension = extensionBar(active, source);
    // Keep the extension in the native button's event path, including menu
    // containment and pointer transitions. The top layer escapes clipping.
    const popup = document.createElement("span");
    popup.id = id;
    popup.setAttribute("role", "tooltip");
    popup.setAttribute("popover", "manual");
    popup.className = extension
      ? "versit-tooltip is-extension"
      : "versit-tooltip is-callout";
    popup.style.display = "block";
    const text = document.createElement("span");
    text.className = "hint-text";
    text.textContent = active.dataset.hint ?? "";
    if (extension) {
      const panel = document.createElement("span");
      panel.className = "hint-panel";
      panel.append(text);
      popup.append(panel);
    } else popup.append(text);
    const host = extension
      ? source
      : (active.closest("dialog[open]") ?? document.body);
    host.append(popup);
    const described = source.querySelector("input") ?? source;
    const previous = described.getAttribute("aria-describedby");
    described.setAttribute(
      "aria-describedby",
      [previous, id].filter(Boolean).join(" "),
    );
    const stale = () =>
      !popup.isConnected ||
      !source.isConnected ||
      !!active.closest("[hidden],dialog:not([open])") ||
      extension !== extensionBar(active, source) ||
      !!active.closest(openMenuTrigger) ||
      active.dataset.hint !== popup.textContent;
    popup.showPopover?.();
    const position = () => {
      if (stale()) {
        setActive(null);
        return;
      }
      if (extension) place(source, popup, extension);
      else placeCallout(source, popup);
    };
    position();
    // The initial notification describes the boxes we just placed.
    let initial = true;
    const resize =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            if (!initial) position();
            initial = false;
          });
    resize?.observe(source);
    resize?.observe(popup);
    const mutations = new MutationObserver(() => {
      if (stale()) setActive(null);
    });
    // Watch only the chain that could detach this source. Changes in a
    // sibling log or file tree cannot invalidate a toolbar label.
    for (
      let ancestor = active.parentElement;
      ancestor;
      ancestor = ancestor.parentElement
    ) {
      mutations.observe(ancestor, {
        childList: true,
        attributes: true,
        attributeFilter: ["aria-expanded", "hidden", "open", "data-hint-bar"],
      });
    }
    mutations.observe(active, {
      childList: true,
      attributes: true,
      subtree: true,
      attributeFilter: [
        "data-hint",
        "aria-expanded",
        "disabled",
        "aria-disabled",
        "aria-busy",
        "hidden",
      ],
    });
    window.addEventListener("resize", position);
    return () => {
      mutations.disconnect();
      resize?.disconnect();
      window.removeEventListener("resize", position);
      if (extension) delete source.dataset.extension;
      if (previous === null) described.removeAttribute("aria-describedby");
      else described.setAttribute("aria-describedby", previous);
      popup.hidePopover?.();
      popup.remove();
    };
  }, [active, id]);
  return null;
}
