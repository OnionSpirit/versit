import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { OverlayTile } from "./OverlayTile";

beforeEach(() => {
  vi.stubGlobal("PointerEvent", MouseEvent);
  for (const [name, implementation] of Object.entries({
    showModal: function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    },
    close: function (this: HTMLDialogElement) {
      this.removeAttribute("open");
    },
  }))
    Object.defineProperty(HTMLDialogElement.prototype, name, {
      configurable: true,
      value: vi.fn(implementation),
    });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("restores dialog and nested scroll positions and the source focus after minimizing", () => {
  const close = vi.fn(),
    minimize = vi.fn();
  const content = (visible: boolean) => (
    <>
      <button>Open</button>
      <OverlayTile
        title="Push"
        className="push"
        visible={visible}
        close={close}
        minimize={minimize}
      >
        <div data-testid="tree">
          <input aria-label="Branch" defaultValue="topic" />
        </div>
      </OverlayTile>
    </>
  );
  const view = render(content(false));
  const source = screen.getByRole("button", { name: "Open" });
  source.focus();
  view.rerender(content(true));
  const dialog = screen.getByRole("dialog"),
    tree = screen.getByTestId("tree");
  dialog.scrollTop = 70;
  tree.scrollTop = 120;
  tree.scrollLeft = 40;
  fireEvent.scroll(dialog);
  fireEvent.scroll(tree);
  view.rerender(content(false));
  expect(document.activeElement).toBe(source);
  dialog.scrollTop = 0;
  tree.scrollTop = 0;
  tree.scrollLeft = 0;
  fireEvent.scroll(tree);
  source.focus();
  view.rerender(content(true));
  expect(dialog.scrollTop).toBe(70);
  expect(tree.scrollTop).toBe(120);
  expect(tree.scrollLeft).toBe(40);
  expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("topic");
  view.unmount();
  expect(close).not.toHaveBeenCalled();
  expect(minimize).not.toHaveBeenCalled();
});

it("only minimizes a backdrop click that also started outside", () => {
  const minimize = vi.fn();
  render(
    <OverlayTile
      title="Push"
      className="push"
      visible
      close={vi.fn()}
      minimize={minimize}
    >
      <button>Inside</button>
    </OverlayTile>,
  );
  const dialog = screen.getByRole("dialog");
  vi.spyOn(dialog, "getBoundingClientRect").mockReturnValue({
    left: 100,
    right: 500,
    top: 100,
    bottom: 400,
  } as DOMRect);
  fireEvent.pointerDown(screen.getByText("Inside"), {
    clientX: 150,
    clientY: 150,
  });
  fireEvent.click(dialog, { clientX: 50, clientY: 50 });
  expect(minimize).not.toHaveBeenCalled();
  fireEvent.pointerDown(dialog, { clientX: 50, clientY: 50 });
  fireEvent.click(dialog, { clientX: 50, clientY: 50 });
  expect(minimize).toHaveBeenCalledOnce();
});

it("closes on its own Escape cancellation and isolates nested dialog cancellation", () => {
  const close = vi.fn();
  const view = render(
    <>
      <button>Open</button>
      <OverlayTile
        title="Push"
        className="push"
        visible={false}
        close={close}
        minimize={vi.fn()}
      >
        <dialog open aria-label="Confirm" />
      </OverlayTile>
    </>,
  );
  screen.getByText("Open").focus();
  view.rerender(
    <>
      <button>Open</button>
      <OverlayTile
        title="Push"
        className="push"
        visible
        close={close}
        minimize={vi.fn()}
      >
        <dialog open aria-label="Confirm" />
      </OverlayTile>
    </>,
  );
  const nested = screen.getByRole("dialog", { name: "Confirm" });
  fireEvent(nested, new Event("cancel", { bubbles: true, cancelable: true }));
  expect(close).not.toHaveBeenCalled();
  const dialog = screen.getByRole("dialog", { name: "Push" });
  fireEvent(dialog, new Event("cancel", { bubbles: true, cancelable: true }));
  expect(close).toHaveBeenCalledOnce();
  view.rerender(
    <>
      <button>Open</button>
      <OverlayTile
        title="Push"
        className="push"
        visible={false}
        close={close}
        minimize={vi.fn()}
      >
        <dialog open aria-label="Confirm" />
      </OverlayTile>
    </>,
  );
  expect(nested.hasAttribute("open")).toBe(false);
  expect(document.activeElement).toBe(screen.getByText("Open"));
});
