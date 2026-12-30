import {
  fireEvent as dispatch,
  configure,
  getQueriesForElement,
  logDOM,
} from "@testing-library/dom";
import { afterEach, vi } from "vitest";
import { mount, flush, type View } from "../src/ui/bindings";

export * from "@testing-library/dom";
// A real focus change emits both the non-bubbling and the bubbling event.
// jsdom fireEvent.focus/blur synthesize only the former.
export const fireEvent = Object.assign(
  (...args: Parameters<typeof dispatch>) => dispatch(...args),
  dispatch,
  {
    focus(...args: Parameters<typeof dispatch.focus>) {
      dispatch.focusIn(...args);
      return dispatch.focus(...args);
    },
    blur(...args: Parameters<typeof dispatch.blur>) {
      dispatch.focusOut(...args);
      return dispatch.blur(...args);
    },
  },
);

type Mount = ReturnType<typeof mount>;
const mounted = new Map<Element, { page: Mount; attached: boolean }>();

export function cleanup() {
  for (const [container, { page, attached }] of mounted) {
    page.unmount();
    if (attached) container.remove();
  }
  mounted.clear();
  flush();
}

afterEach(cleanup);

export function act<T>(action: () => Promise<T>): Promise<T>;
export function act<T>(action: () => T): T;
export function act<T>(action: () => T | Promise<T>): T | Promise<T> {
  try {
    const result = action();
    if (
      result !== null &&
      (typeof result === "object" || typeof result === "function") &&
      "then" in result &&
      typeof result.then === "function"
    ) {
      return Promise.resolve(result).finally(flush);
    }
    flush();
    return result;
  } catch (error) {
    flush();
    throw error;
  }
}

configure({
  eventWrapper: (action) => act(action),
  unstable_advanceTimersWrapper: (action) => act(action),
  asyncWrapper: async (action) => {
    try {
      const result = await action();
      // Let pending IPC microtasks and their signal writes settle.
      if (!vi.isFakeTimers())
        await new Promise((resolve) => setTimeout(resolve, 0));
      return result;
    } finally {
      flush();
    }
  },
});

export function render(
  view: View,
  options: { container?: HTMLElement; baseElement?: HTMLElement } = {},
) {
  const baseElement = options.baseElement ?? document.body;
  const container = options.container ?? document.createElement("div");
  if (!options.container) baseElement.appendChild(container);
  let entry = mounted.get(container);
  if (entry) entry.page.update(view);
  else {
    entry = { page: mount(container, view), attached: !options.container };
    mounted.set(container, entry);
  }
  flush();
  const { page, attached } = entry;
  return {
    container,
    baseElement,
    ...getQueriesForElement(baseElement),
    rerender(next: View) {
      page.update(next);
      flush();
    },
    unmount() {
      if (!mounted.has(container)) return;
      page.unmount();
      mounted.delete(container);
      if (attached) container.remove();
      flush();
    },
    debug: (element: HTMLElement = baseElement) => logDOM(element),
    asFragment: () => {
      const template = document.createElement("template");
      template.innerHTML = container.innerHTML;
      return template.content;
    },
  };
}

export function renderHook<Result, Props>(
  callback: (props: Props) => Result,
  options: { initialProps?: Props } = {},
) {
  const result = { current: undefined as Result };
  const Probe = (props: { value: Props }): View => {
    result.current = callback(props.value);
    return null;
  };
  const probe = (value: Props): View => ({ tag: Probe, props: { value } });
  const page = render(probe(options.initialProps as Props));
  return {
    result,
    rerender(props: Props = options.initialProps as Props) {
      page.rerender(probe(props));
    },
    unmount: page.unmount,
  };
}
