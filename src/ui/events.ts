import type { Ref } from "./types";

export function attach(
  element: Element,
  previous?: Ref<Element>,
  next?: Ref<Element>,
) {
  if (typeof previous === "function") previous(null);
  else if (previous?.current === element) previous.current = null;
  if (typeof next === "function") next(element);
  else if (next) next.current = element;
}

type Style = Record<string, string | number | null | undefined>;
type Props = Record<string, unknown> & { style?: Style };
const scalar = new Set([
  "opacity",
  "flex",
  "flexGrow",
  "flexShrink",
  "zIndex",
  "order",
  "fontWeight",
  "lineHeight",
  "scale",
  "gridColumn",
  "gridRow",
  "gridColumnStart",
  "gridRowStart",
  "strokeWidth",
  "fillOpacity",
  "aspectRatio",
]);
function style(element: Element, old: Style = {}, next: Style = {}) {
  const declaration = (element as HTMLElement).style;
  for (const key of new Set([...Object.keys(old), ...Object.keys(next)])) {
    if (Object.is(old[key], next[key])) continue;
    const value = next[key];
    const raw = key.startsWith("--");
    const name = raw
      ? key
      : key.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());
    if (value == null) declaration.removeProperty(name);
    else
      declaration.setProperty(
        name,
        typeof value === "number" && value !== 0 && !raw && !scalar.has(key)
          ? value + "px"
          : String(value),
      );
  }
}
function names(el: Element, name: string) {
  switch (name) {
    case "onDoubleClick":
      return ["dblclick"];
    case "onFocus":
      return ["focusin"];
    case "onBlur":
      return ["focusout"];
    case "onChange":
      return el instanceof HTMLSelectElement ||
        (el instanceof HTMLInputElement &&
          /^(checkbox|radio|file)$/.test(el.type))
        ? ["change"]
        : ["input", "change"];
    default:
      return [name.slice(2).toLowerCase()];
  }
}
// Listeners keep a stable identity across renders. This matters when an
// action changes a menu while that same pointer event is still bubbling.
const handlers = new WeakMap<
  Element,
  Map<
    string,
    {
      call: EventListener;
      listener: EventListener;
      events: string[];
      capture: boolean;
    }
  >
>();
// A native edit can be rejected without a signal change. Reconcile only the
// edited control, after pending writes but before caret layout effects run.
type Control = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
const controlled = new WeakMap<Element, Props>();
export const edits = new Set<Control>();
export function restoreEditedControls() {
  for (const el of edits) {
    const values = controlled.get(el);
    if (!values) continue;
    if (
      el instanceof HTMLInputElement &&
      values.checked != null &&
      el.checked !== !!values.checked
    )
      el.checked = !!values.checked;
    if (values.value != null && el.value !== String(values.value))
      el.value = String(values.value);
  }
  edits.clear();
}
export function bind(
  schedule: () => void,
  el: Element,
  previous?: Props,
  next?: Props,
) {
  if (next?.value != null || next?.checked != null) controlled.set(el, next);
  else controlled.delete(el);
  if (previous?.style !== next?.style && next)
    style(el, previous?.style, next.style);
  const old = handlers.get(el);
  if (old)
    for (const [key, entry] of old) {
      if (next?.[key]) continue;
      for (const name of entry.events)
        el.removeEventListener(name, entry.listener, entry.capture);
      old.delete(key);
    }
  if (!next) return;
  for (const key of Object.keys(next)) {
    if (!key.startsWith("on") || typeof next[key] !== "function") continue;
    const call = next[key] as EventListener;
    const existing = old?.get(key);
    if (existing) {
      existing.call = call;
      continue;
    }
    const capture = key.endsWith("Capture") && !key.endsWith("PointerCapture");
    const events = names(el, capture ? key.slice(0, -7) : key);
    let lastInput: string | undefined;
    const entry = {
      capture,
      call,
      events,
      listener: (event: Event) => {
        if (event.type === "click" && el.matches(":disabled")) return;
        if (events.length === 2) {
          const value = (el as HTMLInputElement).value;
          if (event.type === "change" && lastInput === value) {
            lastInput = undefined;
            return;
          }
          lastInput = event.type === "input" ? value : undefined;
        }
        if (
          key === "onChange" &&
          !(event as InputEvent).isComposing &&
          controlled.has(el)
        ) {
          edits.add(el as Control);
          schedule();
        }
        entry.call(event);
      },
    };
    if (!handlers.has(el)) handlers.set(el, new Map());
    handlers.get(el)!.set(key, entry);
    for (const name of events)
      el.addEventListener(name, entry.listener, capture);
  }
}
