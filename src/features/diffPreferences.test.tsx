import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readDiffDisplay, useDiffDisplay } from "./diffPreferences";
import { FullDiffButton } from "./FullDiffButton";
beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    clear: () => store.clear(),
  });
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function Viewer({ name }: { name: string }) {
  const display = useDiffDisplay();
  return (
    <section aria-label={name}>
      <button onClick={() => display.setSplit(!display.split)}>
        {name} {display.split ? "split" : "unified"}
      </button>
      <FullDiffButton full={display.full} onChange={display.setFull} />
    </section>
  );
}
it("shares display choices across mounted viewers and remembers them after reopening", () => {
  const view = render(
    <>
      <Viewer name="Commit" />
      <Viewer name="Changes" />
    </>,
  );
  fireEvent.click(screen.getByText("Commit split"));
  expect(screen.getByText("Changes unified")).toBeTruthy();
  fireEvent.click(screen.getAllByLabelText("Show Full File")[0]);
  expect(
    screen
      .getAllByLabelText("Show Full File")
      .every((button) => button.getAttribute("aria-pressed") === "true"),
  ).toBe(true);
  view.unmount();
  render(<Viewer name="Diff" />);
  expect(screen.getByText("Diff unified")).toBeTruthy();
  expect(
    screen.getByLabelText("Show Full File").getAttribute("aria-pressed"),
  ).toBe("true");
  expect(readDiffDisplay()).toEqual({ split: false, full: true });
});
it("accepts storage changes from another window and ignores malformed settings", () => {
  localStorage.setItem(
    "versit.diff-display.v1",
    '{"split":"bad","full":true,"snapshot":true}',
  );
  expect(readDiffDisplay()).toEqual({ split: true, full: true });
  render(<Viewer name="Diff" />);
  localStorage.setItem(
    "versit.diff-display.v1",
    '{"split":false,"full":false}',
  );
  fireEvent(
    window,
    new StorageEvent("storage", { key: "versit.diff-display.v1" }),
  );
  expect(screen.getByText("Diff unified")).toBeTruthy();
  expect(
    screen.getByLabelText("Show Full File").getAttribute("aria-pressed"),
  ).toBe("false");
});
