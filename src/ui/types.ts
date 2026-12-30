/** Types for the Leptos view bridge, and native DOM events. */
export interface ViewElement {
  tag: unknown;
  props: Record<string, unknown>;
  key?: string | number | null;
}
export type View =
  | ViewElement
  | string
  | number
  | bigint
  | boolean
  | null
  | undefined
  | Iterable<View>;

export interface RefObject<T> {
  current: T;
}
export type RefCallback<T> = (value: T | null) => void;
export type Ref<T> = RefObject<T | null> | RefCallback<T> | null;
export type Dispatch<T> = (value: T) => void;
export type SetStateAction<T> = T | ((previous: T) => T);
export type PropsWithChildren<P = object> = P & { children?: View };
export type ComponentType<P = object> = (props: P) => View;

/** A native event with the element that owns the handler preserved in its type. */
export type TargetedEvent<T, E extends Event = Event> = Omit<
  E,
  "currentTarget" | "target"
> & {
  currentTarget: EventTarget & T;
  target: EventTarget;
};
export type ChangeEvent<T = Element> = Omit<TargetedEvent<T>, "target"> & {
  target: EventTarget & T;
};
export type FormEvent<T = Element> = TargetedEvent<T, SubmitEvent>;
export type MouseEvent<T = Element> = TargetedEvent<T, globalThis.MouseEvent>;
export type PointerEvent<T = Element> = TargetedEvent<
  T,
  globalThis.PointerEvent
>;
export type KeyboardEvent<T = Element> = TargetedEvent<
  T,
  globalThis.KeyboardEvent
>;
export type FocusEvent<T = Element> = TargetedEvent<T, globalThis.FocusEvent>;
export type DragEvent<T = Element> = TargetedEvent<T, globalThis.DragEvent>;
export type ClipboardEvent<T = Element> = TargetedEvent<
  T,
  globalThis.ClipboardEvent
>;
export type WheelEvent<T = Element> = TargetedEvent<T, globalThis.WheelEvent>;
export type UIEvent<T = Element> = TargetedEvent<T, globalThis.UIEvent>;
export type EventHandler<E> = {
  handle(event: E): void;
}["handle"];

export type CSSProperties = {
  [property: string]: string | number | undefined;
};

type HandlerProps<T> = {
  onChange?: EventHandler<ChangeEvent<T>>;
  onInput?: EventHandler<ChangeEvent<T>>;
  onBeforeInput?: EventHandler<TargetedEvent<T, InputEvent>>;
  onSubmit?: EventHandler<FormEvent<T>>;
  onReset?: EventHandler<TargetedEvent<T>>;
  onClick?: EventHandler<MouseEvent<T>>;
  onDoubleClick?: EventHandler<MouseEvent<T>>;
  onAuxClick?: EventHandler<MouseEvent<T>>;
  onContextMenu?: EventHandler<MouseEvent<T>>;
  onMouseDown?: EventHandler<MouseEvent<T>>;
  onMouseUp?: EventHandler<MouseEvent<T>>;
  onMouseMove?: EventHandler<MouseEvent<T>>;
  onMouseEnter?: EventHandler<MouseEvent<T>>;
  onMouseLeave?: EventHandler<MouseEvent<T>>;
  onMouseOver?: EventHandler<MouseEvent<T>>;
  onMouseOut?: EventHandler<MouseEvent<T>>;
  onPointerDown?: EventHandler<PointerEvent<T>>;
  onPointerUp?: EventHandler<PointerEvent<T>>;
  onPointerMove?: EventHandler<PointerEvent<T>>;
  onPointerEnter?: EventHandler<PointerEvent<T>>;
  onPointerLeave?: EventHandler<PointerEvent<T>>;
  onPointerOver?: EventHandler<PointerEvent<T>>;
  onPointerOut?: EventHandler<PointerEvent<T>>;
  onPointerCancel?: EventHandler<PointerEvent<T>>;
  onGotPointerCapture?: EventHandler<PointerEvent<T>>;
  onLostPointerCapture?: EventHandler<PointerEvent<T>>;
  onKeyDown?: EventHandler<KeyboardEvent<T>>;
  onKeyUp?: EventHandler<KeyboardEvent<T>>;
  onFocus?: EventHandler<FocusEvent<T>>;
  onBlur?: EventHandler<FocusEvent<T>>;
  onScroll?: EventHandler<UIEvent<T>>;
  onScrollEnd?: EventHandler<UIEvent<T>>;
  onWheel?: EventHandler<WheelEvent<T>>;
  onDrag?: EventHandler<DragEvent<T>>;
  onDragStart?: EventHandler<DragEvent<T>>;
  onDragEnd?: EventHandler<DragEvent<T>>;
  onDragEnter?: EventHandler<DragEvent<T>>;
  onDragLeave?: EventHandler<DragEvent<T>>;
  onDragOver?: EventHandler<DragEvent<T>>;
  onDrop?: EventHandler<DragEvent<T>>;
  onCopy?: EventHandler<ClipboardEvent<T>>;
  onCut?: EventHandler<ClipboardEvent<T>>;
  onPaste?: EventHandler<ClipboardEvent<T>>;
  onClose?: EventHandler<TargetedEvent<T>>;
  onCancel?: EventHandler<TargetedEvent<T>>;
  onToggle?: EventHandler<TargetedEvent<T, ToggleEvent>>;
  onBeforeToggle?: EventHandler<TargetedEvent<T>>;
  onLoad?: EventHandler<TargetedEvent<T>>;
  onError?: EventHandler<TargetedEvent<T>>;
  onAnimationStart?: EventHandler<TargetedEvent<T, AnimationEvent>>;
  onAnimationEnd?: EventHandler<TargetedEvent<T, AnimationEvent>>;
  onAnimationIteration?: EventHandler<TargetedEvent<T, AnimationEvent>>;
  onTransitionEnd?: EventHandler<TargetedEvent<T, TransitionEvent>>;
  onCompositionStart?: EventHandler<TargetedEvent<T, CompositionEvent>>;
  onCompositionUpdate?: EventHandler<TargetedEvent<T, CompositionEvent>>;
  onCompositionEnd?: EventHandler<TargetedEvent<T, CompositionEvent>>;
};
export type DOMAttributes<T> = HandlerProps<T> & {
  [K in keyof HandlerProps<T> as `${K}Capture`]?: HandlerProps<T>[K];
} & {
  children?: View;
};

/** Scalar DOM properties are accepted as attributes, with style and refs typed separately. */
type ScalarProperties<T> = {
  [
    K in keyof T as T[K] extends string | number | boolean | null ? K : never
  ]?: T[K];
};
export type HTMLAttributes<T = HTMLElement> = DOMAttributes<T> &
  Omit<
    ScalarProperties<T>,
    "style" | "className" | "hidden" | "value" | "type" | "contentEditable"
  > &
  (T extends HTMLInputElement ? { list?: string } : object) & {
    key?: string | number | null;
    ref?: Ref<T>;
    id?: string;
    className?: string;
    class?: string;
    style?: CSSProperties;
    title?: string;
    role?: string;
    slot?: string;
    tabIndex?: number;
    hidden?: boolean | "until-found";
    autoFocus?: boolean;
    autoComplete?: string;

    contentEditable?: boolean | "true" | "false" | "plaintext-only";
    draggable?: boolean;
    spellCheck?: boolean;
    htmlFor?: string;
    defaultValue?: string | number | readonly string[];
    defaultChecked?: boolean;
    value?: string | number | readonly string[];
    checked?: boolean;
    disabled?: boolean;
    name?: string;
    type?: string;
    form?: string;
    formAction?: string;
    formEncType?: string;
    formMethod?: string;
    formNoValidate?: boolean;
    formTarget?: string;
    popover?: "auto" | "manual" | "hint";
    popoverTarget?: string;
    popoverTargetAction?: "show" | "hide" | "toggle";
    [attribute: `data-${string}`]: string | number | boolean | undefined;
    [attribute: `aria-${string}`]: string | number | boolean | null | undefined;
  };
export type ButtonHTMLAttributes<T = HTMLButtonElement> = HTMLAttributes<T>;
export type InputHTMLAttributes<T = HTMLInputElement> = HTMLAttributes<T>;
export type TextareaHTMLAttributes<T = HTMLTextAreaElement> = HTMLAttributes<T>;
export type SelectHTMLAttributes<T = HTMLSelectElement> = HTMLAttributes<T>;
export type SVGAttributes<T = SVGElement> = DOMAttributes<T> & {
  key?: string | number | null;
  ref?: Ref<T>;
  children?: View;
  className?: string;
  class?: string;
  style?: CSSProperties;
  role?: string;
  tabIndex?: number;
  xmlns?: string;
  [attribute: string]: unknown;
};
export type SVGProps<T = SVGSVGElement> = SVGAttributes<T>;
export type ComponentProps<T> = T extends (props: infer P) => View
  ? P
  : T extends keyof IntrinsicElementMap
    ? IntrinsicElementMap[T]
    : never;

type IntrinsicElementMap = {
  [Tag in keyof HTMLElementTagNameMap]: HTMLAttributes<
    HTMLElementTagNameMap[Tag]
  >;
} & {
  [
    Tag in Exclude<keyof SVGElementTagNameMap, keyof HTMLElementTagNameMap>
  ]: SVGAttributes<SVGElementTagNameMap[Tag]>;
};

declare global {
  // TypeScript uses this namespace to type-check the preserved JSX syntax.
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace JSX {
    type Element = ViewElement;
    type ElementType = keyof IntrinsicElements | ((props: never) => View);
    interface ElementChildrenAttribute {
      children: object;
    }
    interface IntrinsicAttributes {
      key?: string | number | null;
    }
    type IntrinsicElements = IntrinsicElementMap;
  }
}
