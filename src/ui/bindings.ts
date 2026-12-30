// TypeScript controllers supply input values and actions to the Leptos owner.
// UiSignal.read() subscribes the current Rust effect, write() invalidates just
// the scopes that read it. No DOM tree or scheduling of renders lives here.
import { DesktopView, UiSignal, batchUi } from "../../generated/diff/diff.js";
import { attach, bind, edits, restoreEditedControls } from "./events";
import type {
  RefObject,
  Ref,
  SetStateAction,
  View,
  ViewElement,
  SVGProps,
} from "./types";
export type * from "./types";

type Props = Record<string, unknown>;
type Controller = (props: Props) => View;
type Context = Map<symbol, unknown>;
type Cleanup = () => void;
type Action = () => Cleanup | void;
type Slot = { value: unknown; release?: Cleanup };
type List = readonly unknown[];
type Watch = { deps?: List; action: Action; slot: Slot; scope: Scope };
const writes = new Map<UiSignal, unknown>();
const layout = new Set<Watch>();
const effects = new Set<Watch>();
const autofocus = new Set<HTMLElement>();
let scheduled = false,
  flushing = false;
function schedule() {
  if (!scheduled && !flushing) {
    scheduled = true;
    void Promise.resolve().then(flush);
  }
}
function run(queue: Set<Watch>) {
  for (const effect of queue) {
    queue.delete(effect);
    if (!effect.scope.live) continue;
    effect.slot.release?.();
    const cleanup = effect.action();
    effect.slot.release = typeof cleanup === "function" ? cleanup : undefined;
  }
}
export function flush() {
  scheduled = false;
  if (flushing) return;
  flushing = true;
  try {
    let count = 0;
    while (
      writes.size ||
      effects.size ||
      layout.size ||
      autofocus.size ||
      edits.size
    ) {
      if (++count > 100)
        throw Error("A view repeatedly changed its own inputs.");
      if (writes.size) {
        const batch = [...writes];
        writes.clear();
        batchUi(() => {
          for (const [signal, value] of batch) signal.write(value);
        });
      }
      restoreEditedControls();
      for (const element of autofocus) if (element.isConnected) element.focus();
      autofocus.clear();
      run(layout);
      if (!writes.size) run(effects);
    }
  } finally {
    flushing = false;
  }
}

let current: Scope;
function evaluateIn(scope: Scope, factory: Controller, props: Props) {
  const parent = current;
  current = scope;
  try {
    return factory(props);
  } finally {
    current = parent;
  }
}
const cached = new WeakSet<object>();
class Scope {
  live = true;
  index = 0;
  slots: Slot[] = [];
  pending: [Set<Watch>, Watch][] = [];
  source?: Context;
  inherited?: Context;
  props?: Props;
  constructor(readonly factory: Controller) {}
  unchanged(props: Props, context?: Context) {
    if (!cached.has(this.factory) || context !== this.source || !this.props)
      return false;
    const prev = this.props;
    const keys = Object.keys(props);
    return (
      keys.length === Object.keys(prev).length &&
      keys.every((k) => Object.is(props[k], prev[k]))
    );
  }
  evaluate(props: Props, context?: Context) {
    this.index = 0;
    this.props = props;
    this.inherited = this.source = context;
    return evaluateIn(this, this.factory, props);
  }
  context() {
    return this.inherited;
  }
  rendered() {
    for (const [queue, effect] of this.pending) queue.add(effect);
    this.pending.length = 0;
    if (effects.size || layout.size) schedule();
  }
  dispose() {
    this.live = false;
    for (const slot of this.slots) slot.release?.();
    this.slots.length = 0;
  }
}

function local<T>(create: (slot: Slot) => T): T {
  const i = current.index++;
  let slot = current.slots[i];
  if (!slot) {
    current.slots[i] = slot = { value: undefined };
    slot.value = create(slot);
  }
  return slot.value as T;
}

export function viewState<T>(): [
  T | undefined,
  (change: SetStateAction<T | undefined>) => void,
];
export function viewState<T>(
  init: T | (() => T),
): [T, (change: SetStateAction<T>) => void];
export function viewState<T>(init?: T | (() => T)) {
  const [signal, set] = local((slot) => {
    const signal = new UiSignal(
      typeof init === "function" ? (init as () => T)() : init,
    );
    let live = true;
    slot.release = () => {
      live = false;
      writes.delete(signal);
      signal.free();
    };
    function set(value: SetStateAction<T>) {
      if (!live) return;
      const prev = writes.has(signal) ? writes.get(signal) : signal.read();
      const next =
        typeof value === "function" ? (value as (v: T) => T)(prev as T) : value;
      if (!Object.is(prev, next)) {
        writes.set(signal, next);
        schedule();
      }
    }
    return [signal, set] as const;
  });
  return [signal.read(), set];
}
export { viewState as state, viewRef as ref };

export function viewRef<T>(initial: T): RefObject<T>;
export function viewRef<T>(initial: T | null): RefObject<T | null>;
export function viewRef<T>(initial: T) {
  return local(() => ({ current: initial }));
}

let nextId = 0;
export function uniqueId() {
  return local(() => "versit-" + ++nextId);
}
function equal(a?: List, b?: List) {
  return (
    a &&
    b &&
    a.length === b.length &&
    a.every((value, i) => Object.is(value, b[i]))
  );
}
function watch(queue: Set<Watch>, action: Action, deps?: List) {
  const binding = local<Watch>((slot) => ({ action, scope: current, slot }));
  if (equal(binding.deps, deps)) return;
  binding.deps = deps;
  binding.action = action;
  current.pending.push([queue, binding]);
}
export function afterLayout(action: Action, deps?: List) {
  watch(layout, action, deps);
}
export function observe(action: Action, deps?: List) {
  watch(effects, action, deps);
}
export function derived<T>(get: () => T, deps: List) {
  const result = local<{ deps?: List; value?: T }>(() => ({}));
  if (!equal(result.deps, deps)) {
    result.deps = deps;
    result.value = get();
  }
  return result.value as T;
}
export function stable<T>(value: T, deps: List) {
  return derived(() => value, deps);
}
export function external<T>(
  subscribe: (fn: () => void) => Cleanup,
  read: () => T,
) {
  const [, refresh] = viewState(0);
  const initial = read();
  const last = viewRef(initial);
  last.current = initial;
  afterLayout(() => {
    const sync = () => {
      if (!Object.is(last.current, read())) refresh((v) => v + 1);
    };
    const stop = subscribe(sync);
    sync();
    return stop;
  }, [subscribe, read]);
  return initial;
}
export function defineContext<T>(initial: T) {
  const id = Symbol();
  function Provider({ value, children }: { value: T; children?: View }) {
    current.inherited = derived(
      () => new Map(current.source).set(id, value),
      [current.source, value],
    );
    return children;
  }
  return { id, initial, Provider };
}
export function readContext<T>({ id, initial }: { id: symbol; initial: T }): T {
  return current.source?.has(id) ? (current.source.get(id) as T) : initial;
}
export function reuse<T extends (props: never) => View>(factory: T): T {
  cached.add(factory);
  return factory;
}

export function withProps(view: ViewElement, props: Props) {
  return { ...view, props: { ...view.props, ...props } };
}
export function portal(children: View, tag: Element): ViewElement {
  return { tag, props: {}, children } as ViewElement;
}
export function native<P extends object>(name: string) {
  return (props: P): ViewElement =>
    ({
      tag: name,
      props,
      children: (props as { children?: View }).children,
    }) as ViewElement;
}

export function icon(name: string) {
  const canonical = "lucide-" + name;
  const alternate = canonical.replace(/-(\d+)/g, "$1");
  const classes =
    alternate === canonical
      ? "lucide " + canonical
      : "lucide " + alternate + " " + canonical;
  function glyph({
    size = 24,
    color = "currentColor",
    strokeWidth = 2,
    absoluteStrokeWidth,
    className,
    children,
    ...rest
  }: SVGProps & {
    size?: number | string;
    color?: string;
    strokeWidth?: number | string;
    absoluteStrokeWidth?: boolean;
    ref?: Ref<SVGSVGElement>;
  }): ViewElement {
    return {
      tag: "@" + name,
      props: {
        xmlns: "http://www.w3.org/2000/svg",
        width: size,
        height: size,
        viewBox: "0 0 24 24",
        fill: "none",
        stroke: color,
        strokeWidth: absoluteStrokeWidth
          ? (Number(strokeWidth) * 24) / Number(size)
          : strokeWidth,
        strokeLinecap: "round",
        strokeLinejoin: "round",
        className: className ? classes + " " + className : classes,
        ...(!children &&
        !Object.keys(rest).some(
          (k) => k.startsWith("aria-") || k === "role" || k === "title",
        )
          ? { "aria-hidden": "true" }
          : {}),
        ...rest,
      },
      children,
    } as ViewElement;
  }
  return reuse(glyph);
}

export function deferred<T extends (p: never) => View>(
  load: () => Promise<{ default: T }>,
) {
  let promise: ReturnType<typeof load> | undefined;
  let loaded: T | undefined;
  return (props: Parameters<T>[0]) => {
    const [, update] = viewState(0);
    observe(() => {
      if (loaded) return;
      promise ??= load();
      void promise.then((m) => {
        loaded = m.default;
        update(1);
      });
    }, []);
    const fallback = readContext(loading);
    return loaded ? ({ tag: loaded, props } as ViewElement) : fallback;
  };
}
const loading = defineContext<View>(null);
export function Pending({
  children,
  fallback,
}: {
  children?: View;
  fallback: View;
}) {
  return loading.Provider({ value: fallback, children });
}
export function Fragment({ children }: { children?: View }) {
  return children;
}
const bridge = {
  controller: (factory: Controller) => new Scope(factory),
  attach,
  bind: bind.bind(null, schedule),
  focus: (el: HTMLElement) => autofocus.add(el),
};
export function mount(parent: Element, view: View) {
  const page = new DesktopView(parent, bridge, view);
  let live = true;
  flush();
  return {
    update(next: View) {
      if (live) {
        flush();
        page.update(next);
        flush();
      }
    },
    unmount() {
      if (live) {
        live = false;
        page.free();
        flush();
      }
    },
  };
}
