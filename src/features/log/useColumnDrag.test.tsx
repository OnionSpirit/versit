import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { useColumnDrag } from "./useColumnDrag";
import type { LogColumn } from "./LogView";

const initial: LogColumn[] = ["Commit message", "Author", "Revision"];
const widths: Record<string, number> = {
  "Commit message": 120,
  Author: 60,
  Revision: 80,
};

const originalAnimate = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  "animate",
);
const originalPointerId = Object.getOwnPropertyDescriptor(
  MouseEvent.prototype,
  "pointerId",
);

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  for (const [prototype, name, descriptor] of [
    [HTMLElement.prototype, "animate", originalAnimate],
    [MouseEvent.prototype, "pointerId", originalPointerId],
  ] as const) {
    if (descriptor) Object.defineProperty(prototype, name, descriptor);
    else Reflect.deleteProperty(prototype, name);
  }
});

function setup(reduced = false, viewportWidth = 260, initialScroll = 0) {
  const frames = new Map<number, FrameRequestCallback>();
  let frameId = 0;
  let time = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.set(++frameId, callback);
    return frameId;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  function frame() {
    act(() => {
      const callbacks = [...frames.values()];
      frames.clear();
      time += 16;
      callbacks.forEach((callback) => callback(time));
    });
  }
  vi.stubGlobal("PointerEvent", MouseEvent);
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: reduced })),
  );
  // MouseEvent does not supply pointer identity in jsdom.
  Object.defineProperty(MouseEvent.prototype, "pointerId", {
    configurable: true,
    get: () => 1,
  });
  const reorder = vi.fn();
  const animate = vi.fn(() => ({ cancel: vi.fn() }) as unknown as Animation);
  vi.stubGlobal("Animation", class {});
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      if (this.classList.contains("log-columns"))
        return new DOMRect(100, 0, viewportWidth, 25);
      const scroll = this.closest(".log-columns")?.scrollLeft ?? 0;
      if (this.classList.contains("log-column-heading"))
        return new DOMRect(100 - scroll, 0, 260, 25);
      if (!this.classList.contains("log-column-name"))
        return new DOMRect(0, 0, 0, 0);
      const siblings = Array.from(this.parentElement!.children).filter((node) =>
        node.classList.contains("log-column-name"),
      );
      let left = 100 - scroll;
      for (const sibling of siblings) {
        if (sibling === this) break;
        left += widths[(sibling as HTMLElement).dataset.columnName!];
      }
      const offset = Number(
        this.style.transform.match(/translateX\(([-\d.]+)px\)/)?.[1] ?? 0,
      );
      return new DOMRect(
        left + offset,
        0,
        widths[this.dataset.columnName!],
        25,
      );
    },
  );
  Object.defineProperty(HTMLElement.prototype, "animate", {
    configurable: true,
    value: animate,
  });
  function Heading() {
    const [names, setNames] = useState(initial);
    const propsFor = useColumnDrag(names, (source, target) => {
      reorder(source, target);
      setNames((previous) => {
        const next = [...previous];
        const from = next.indexOf(source);
        const to = next.indexOf(target);
        next.splice(from, 1);
        next.splice(to, 0, source);
        return next;
      });
    });
    return (
      <div className="log-columns" data-testid="viewport">
        <div className="log-column-heading" data-testid="heading">
          {names.map((name) => (
            <span key={name} className="log-column-name" {...propsFor(name)}>
              <span>{name}</span>
            </span>
          ))}
          <span className="log-column-handle" data-testid="grip" />
        </div>
      </div>
    );
  }
  const result = render(<Heading />);
  const viewport = screen.getByTestId("viewport");
  Object.defineProperties(viewport, {
    clientWidth: { configurable: true, value: viewportWidth },
    scrollWidth: { configurable: true, value: 260 },
  });
  viewport.scrollLeft = initialScroll;
  const heading = screen.getByTestId("heading");
  const capture = vi.fn();
  const release = vi.fn();
  heading.setPointerCapture = capture;
  heading.hasPointerCapture = () => true;
  heading.releasePointerCapture = release;
  const source = screen
    .getByText("Commit message")
    .closest<HTMLElement>(".log-column-name")!;
  const order = () =>
    Array.from(heading.querySelectorAll(".log-column-name")).map(
      (node) => node.textContent,
    );
  return {
    ...result,
    heading,
    source,
    reorder,
    animate,
    capture,
    release,
    order,
    viewport,
    frame,
    frames,
  };
}

it("requires a primary button and four pixels of movement, leaving grips alone", () => {
  const { source, reorder, capture } = setup();
  fireEvent.pointerDown(screen.getByTestId("grip"), {
    button: 0,
    clientX: 110,
  });
  fireEvent.pointerMove(document, { clientX: 245 });
  fireEvent.pointerDown(source, { button: 2, clientX: 110 });
  fireEvent.pointerMove(document, { clientX: 245 });
  expect(capture).not.toHaveBeenCalled();
  expect(reorder).not.toHaveBeenCalled();

  fireEvent.pointerDown(source, { button: 0, clientX: 110 });
  expect(capture).toHaveBeenCalledWith(1);
  fireEvent.pointerMove(document, { clientX: 113 });
  expect(source.dataset.columnDragging).toBeUndefined();
  fireEvent.pointerMove(document, { clientX: 114 });
  expect(source.dataset.columnDragging).toBe("true");
  expect(source.style.transform).toBe("translateX(4px)");
  expect(reorder).not.toHaveBeenCalled();
});

it("moves the actual keyed source smoothly and does not oscillate across unequal widths", () => {
  const { source, reorder, animate, heading, capture, order } = setup();
  fireEvent.pointerDown(source, { button: 0, clientX: 110 });
  fireEvent.pointerMove(document, { clientX: 245 });
  expect(order()).toEqual(["Author", "Commit message", "Revision"]);
  expect(screen.getByText("Commit message").parentElement).toBe(source);
  expect(source.getBoundingClientRect().left).toBe(235);
  expect(source.style.transform).toBe("translateX(75px)");
  expect(animate).toHaveBeenCalledWith(
    [{ transform: "translateX(120px)" }, { transform: "translateX(0)" }],
    { duration: 140, easing: "ease-out" },
  );
  expect(capture).toHaveBeenCalledTimes(1);
  expect(heading.contains(source)).toBe(true);
  fireEvent.pointerMove(document, { clientX: 245 });
  expect(reorder).toHaveBeenCalledTimes(1);
  fireEvent.pointerMove(document, { clientX: 350 });
  expect(order()).toEqual(["Author", "Revision", "Commit message"]);
  expect(source.getBoundingClientRect().left).toBe(240);
  fireEvent.pointerMove(document, { clientX: 120 });
  expect(order()).toEqual(initial);
  expect(source.getBoundingClientRect().left).toBe(110);
});

it("animates the source into its destination on release and releases heading capture", () => {
  const { source, animate, release, reorder } = setup();
  fireEvent.pointerDown(source, { button: 0, clientX: 110 });
  fireEvent.pointerMove(document, { clientX: 245 });
  fireEvent.pointerUp(document, { clientX: 245 });
  expect(source.style.transform).toBe("");
  expect(source.dataset.columnDragging).toBeUndefined();
  expect(animate).toHaveBeenLastCalledWith(
    [{ transform: "translateX(75px)" }, { transform: "translateX(0)" }],
    { duration: 140, easing: "ease-out" },
  );
  expect(release).toHaveBeenCalledWith(1);
  fireEvent.pointerMove(document, { clientX: 350 });
  expect(reorder).toHaveBeenCalledTimes(1);
});

it.each(["pointercancel", "lostpointercapture"])(
  "cleans up a drag after %s",
  (event) => {
    const { source, heading, reorder } = setup();
    fireEvent.pointerDown(source, { button: 0, clientX: 110 });
    fireEvent.pointerMove(document, { clientX: 245 });
    fireEvent(
      event === "lostpointercapture" ? heading : document,
      new MouseEvent(event, { bubbles: true }),
    );
    expect(source.style.transform).toBe("");
    expect(source.dataset.columnDragging).toBeUndefined();
    fireEvent.pointerMove(document, { clientX: 350 });
    expect(reorder).toHaveBeenCalledTimes(1);
  },
);

it("respects reduced motion for neighbors and the settling source", () => {
  const { source, animate, order } = setup(true);
  fireEvent.pointerDown(source, { button: 0, clientX: 110 });
  fireEvent.pointerMove(document, { clientX: 245 });
  expect(source.getBoundingClientRect().left).toBe(235);
  fireEvent.pointerUp(document);
  expect(order()).toEqual(["Author", "Commit message", "Revision"]);
  expect(animate).not.toHaveBeenCalled();
});

it("removes document listeners and animations when unmounted during a drag", () => {
  const { source, animate, unmount, reorder, release } = setup();
  fireEvent.pointerDown(source, { button: 0, clientX: 110 });
  fireEvent.pointerMove(document, { clientX: 245 });
  const animation = animate.mock.results[0].value;
  unmount();
  expect(animation.cancel).toHaveBeenCalled();
  expect(release).toHaveBeenCalledWith(1);
  fireEvent.pointerMove(document, { clientX: 350 });
  expect(reorder).toHaveBeenCalledTimes(1);
});

it("auto-scrolls to the last offscreen column while the pointer stays at the right edge", () => {
  const { source, viewport, frame, frames, order } = setup(false, 160);
  fireEvent.pointerDown(screen.getByText("Commit message"), {
    button: 0,
    clientX: 110,
  });
  // Moving the source can expand scrollWidth, but must not extend the range.
  Object.defineProperty(viewport, "scrollWidth", {
    configurable: true,
    value: 520,
  });
  fireEvent.pointerMove(document, { clientX: 255 });
  for (let i = 0; i < 30; i++) frame();
  expect(viewport.scrollLeft).toBe(100);
  expect(order()).toEqual(["Author", "Revision", "Commit message"]);
  expect(source.dataset.columnDragging).toBe("true");
  expect(frames.size).toBe(0);
  fireEvent.pointerUp(document);
});

it("auto-scrolls back to the first column and remains usable with reduced motion", () => {
  const { viewport, frame, frames, order, animate } = setup(true, 160, 100);
  const source = screen
    .getByText("Revision")
    .closest<HTMLElement>(".log-column-name")!;
  fireEvent.pointerDown(source, { button: 0, clientX: 190 });
  fireEvent.pointerMove(document, { clientX: 105 });
  for (let i = 0; i < 30; i++) frame();
  expect(viewport.scrollLeft).toBe(0);
  expect(order()).toEqual(["Revision", "Commit message", "Author"]);
  expect(frames.size).toBe(0);
  expect(animate).not.toHaveBeenCalled();
  fireEvent.pointerUp(document);
});

it.each(["pointerup", "pointercancel", "lostpointercapture", "unmount"])(
  "stops pending edge scrolling after %s",
  (event) => {
    const { source, viewport, heading, frame, frames, unmount } = setup(
      false,
      160,
    );
    fireEvent.pointerDown(source, { button: 0, clientX: 110 });
    fireEvent.pointerMove(document, { clientX: 255 });
    expect(frames.size).toBe(1);
    if (event === "unmount") unmount();
    else
      fireEvent(
        event === "lostpointercapture" ? heading : document,
        new MouseEvent(event, { bubbles: true }),
      );
    frame();
    expect(frames.size).toBe(0);
    expect(viewport.scrollLeft).toBe(0);
  },
);

it("updates the source and frozen hit regions when the viewport is scrolled during a drag", () => {
  const { source, viewport, order } = setup(false, 160);
  fireEvent.pointerDown(source, { button: 0, clientX: 110 });
  fireEvent.pointerMove(document, { clientX: 180 });
  expect(source.getBoundingClientRect().left).toBe(170);
  viewport.scrollLeft = 100;
  fireEvent.scroll(viewport);
  expect(source.getBoundingClientRect().left).toBe(140);
  expect(order()).toEqual(["Author", "Revision", "Commit message"]);
  fireEvent.pointerUp(document);
});

it("does not start edge scrolling before the drag threshold or after leaving the edge", () => {
  const { viewport, frame, frames } = setup(false, 160);
  const source = screen
    .getByText("Author")
    .closest<HTMLElement>(".log-column-name")!;
  fireEvent.pointerDown(source, { button: 0, clientX: 250 });
  fireEvent.pointerMove(document, { clientX: 253 });
  expect(frames.size).toBe(0);
  expect(viewport.scrollLeft).toBe(0);
  fireEvent.pointerMove(document, { clientX: 255 });
  expect(frames.size).toBe(1);
  fireEvent.pointerMove(document, { clientX: 180 });
  frame();
  expect(frames.size).toBe(0);
  expect(viewport.scrollLeft).toBe(0);
  fireEvent.pointerUp(document);
});
