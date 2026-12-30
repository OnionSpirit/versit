import type { ViewElement, View } from "./types";
export { Fragment } from "./bindings";

type Input = Record<string, unknown> & {
  children?: View;
  key?: string | number;
};
export function jsx(
  tag: unknown,
  values: Input,
  key?: string | number,
): ViewElement {
  if ("key" in values) {
    const { key: explicit, ...rest } = values;
    key = explicit ?? key;
    values = rest;
  }
  if (typeof tag === "string" || typeof tag === "number") {
    const { children, ...props } = values;
    return { tag, key, props, children } as ViewElement;
  }
  return { tag, key, props: values };
}
export { jsx as jsxs, jsx as jsxDEV };
