import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ErrorNotice, OperationNotice } from "./ErrorNotice";
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("stacks independent errors outside the workspace without taking focus", () => {
  const close = vi.fn();
  const view = render(
    <main>
      <button autoFocus>Refresh</button>
      <ErrorNotice message="Refresh failed" onDismiss={close} />
      <ErrorNotice message="Another failure" />
    </main>,
  );
  const notices = screen.getAllByRole("alert");
  expect(notices).toHaveLength(2);
  expect(notices[0].closest(".error-stack")).toBe(
    notices[1].closest(".error-stack"),
  );
  expect(notices[0].closest("main")).toBeNull();
  expect(document.activeElement).toBe(screen.getByText("Refresh"));
  fireEvent.click(screen.getAllByLabelText("Dismiss error")[0]);
  expect(close).toHaveBeenCalledOnce();
  fireEvent.click(screen.getAllByLabelText("Dismiss error").at(-1)!);
  expect(screen.queryByText("Another failure")).toBeNull();
  view.unmount();
  expect(document.querySelector(".error-stack")).toBeNull();
});

it("keeps a tile's notices inside its dialog and hides inactive workspaces", async () => {
  const view = render(
    <>
      <dialog open>
        <ErrorNotice message="Push failed" />
      </dialog>
      <section hidden>
        <ErrorNotice message="Hidden error" />
      </section>
    </>,
  );
  expect(screen.getByText("Push failed").closest("dialog")).toBeTruthy();
  expect(screen.queryByText("Hidden error")).toBeNull();
  view.rerender(
    <>
      <dialog open />
      <section>
        <ErrorNotice message="Hidden error" />
      </section>
    </>,
  );
  await waitFor(() => expect(screen.getByText("Hidden error")).toBeTruthy());
});

it("shares the stack and keeps progress dismissed until the result arrives", () => {
  function items(progress?: number) {
    return (
      <>
        <ErrorNotice message="Other error" />
        <OperationNotice
          pending={progress !== undefined}
          message={
            progress === undefined
              ? "Fetch completed."
              : "Fetch… " + progress + "%"
          }
        />
      </>
    );
  }
  const view = render(items(5));
  expect(screen.getByRole("status").closest(".error-stack")).toBe(
    screen.getByRole("alert").closest(".error-stack"),
  );
  fireEvent.click(screen.getByLabelText("Dismiss result"));
  view.rerender(items(85));
  expect(screen.queryByRole("status")).toBeNull();
  view.rerender(items());
  expect(screen.getByRole("status").textContent).toBe("Fetch completed.");
  fireEvent.click(screen.getByLabelText("Dismiss result"));
  expect(screen.getByRole("alert")).toBeTruthy();
});

it("counts down results once across rerenders and keeps errors and progress visible", () => {
  vi.useFakeTimers();
  const close = vi.fn();
  const items = () => (
    <>
      <OperationNotice message="Fetch completed." onDismiss={close} />
      <ErrorNotice message="Failed" />
      <OperationNotice pending message="Pulling…" />
    </>
  );
  const view = render(items());
  expect(document.querySelectorAll(".notice-countdown")).toHaveLength(1);
  act(() => vi.advanceTimersByTime(4000));
  view.rerender(items());
  act(() => vi.advanceTimersByTime(1999));
  expect(screen.getByText("Fetch completed.")).toBeTruthy();
  act(() => vi.advanceTimersByTime(1));
  expect(screen.queryByText("Fetch completed.")).toBeNull();
  expect(close).toHaveBeenCalledOnce();
  expect(screen.getByText("Failed")).toBeTruthy();
  expect(screen.getByText("Pulling…")).toBeTruthy();
});
it("pauses while hovered or focused and resumes the remaining countdown", () => {
  vi.useFakeTimers();
  render(<OperationNotice message="Fetch completed." />);
  const notice = screen.getByRole("status");
  act(() => vi.advanceTimersByTime(2000));
  fireEvent.pointerEnter(notice);
  fireEvent.focus(screen.getByLabelText("Dismiss result"));
  act(() => vi.advanceTimersByTime(9000));
  fireEvent.pointerLeave(notice);
  act(() => vi.advanceTimersByTime(9000));
  expect(screen.getByRole("status")).toBeTruthy();
  fireEvent.blur(screen.getByLabelText("Dismiss result"), {
    relatedTarget: document.body,
  });
  act(() => vi.advanceTimersByTime(3999));
  expect(screen.getByRole("status")).toBeTruthy();
  act(() => vi.advanceTimersByTime(1));
  expect(screen.queryByRole("status")).toBeNull();
});
it("starts a new result countdown and cancels the old callback on manual dismissal", () => {
  vi.useFakeTimers();
  const old = vi.fn(),
    next = vi.fn();
  const view = render(<OperationNotice message="Fetched." onDismiss={old} />);
  act(() => vi.advanceTimersByTime(5000));
  view.rerender(<OperationNotice message="Pushed." onDismiss={next} />);
  act(() => vi.advanceTimersByTime(5000));
  expect(old).not.toHaveBeenCalled();
  expect(screen.getByText("Pushed.")).toBeTruthy();
  fireEvent.click(screen.getByLabelText("Dismiss result"));
  act(() => vi.advanceTimersByTime(5000));
  expect(next).toHaveBeenCalledOnce();
});
