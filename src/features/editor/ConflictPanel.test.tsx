import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { ConflictPanel } from "./ConflictPanel";

vi.mock("./SourcePreview", () => ({
  SourcePreview: ({ text }: { text: string }) => <pre>{text}</pre>,
}));

const text =
  "manual\n<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> topic\nkept\n<<<<<<< HEAD\nsecond left\n=======\nsecond right\n>>>>>>> topic\n";
const sides = {
  base: { oid: "base", text: "original" },
  ours: { oid: "left", text: "full left" },
  theirs: { oid: "right", text: "full right" },
  token: "sides",
};
afterEach(cleanup);
it("preserves editable result between both sources and replaces only the selected block", () => {
  const accept = vi.fn(),
    reveal = vi.fn();
  render(
    <ConflictPanel
      sides={sides}
      text={text}
      disabled={false}
      accept={accept}
      reveal={reveal}
      result={<textarea aria-label="Result text" defaultValue={text} />}
    />,
  );
  expect(screen.getByLabelText("Editable result").previousElementSibling).toBe(
    screen.getByLabelText("Left source"),
  );
  expect(screen.getByLabelText("Editable result").nextElementSibling).toBe(
    screen.getByLabelText("Right source"),
  );
  fireEvent.click(screen.getByRole("button", { name: "Next conflict" }));
  expect(reveal.mock.calls[0][0].ours).toBe("second left\n");
  fireEvent.click(screen.getByRole("button", { name: "Accept both" }));
  const [block, insert] = accept.mock.calls[0];
  expect(insert).toBe("second left\nsecond right\n");
  expect(text.slice(0, block.from)).toContain("manual\n<<<<<<< HEAD");
  expect(screen.getByLabelText("Result text").textContent).toBe(text);
});
it.each(["full right", "\uFEFFfull right", "\uFEFFfull right\r\n"])(
  "normalizes the whole file %j for the editable buffer after confirmation",
  (value) => {
    const accept = vi.fn();
    render(
      <ConflictPanel
        sides={{ ...sides, theirs: { ...sides.theirs, text: value } }}
        text={text}
        disabled={false}
        accept={accept}
      />,
    );
    fireEvent.click(screen.getByRole("checkbox", { name: "Whole files" }));
    fireEvent.click(screen.getByRole("button", { name: "Use right file…" }));
    expect(accept).not.toHaveBeenCalled();
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Replace result",
      }),
    );
    expect(accept).toHaveBeenCalledWith(
      { from: 0, to: text.length, ours: "", theirs: "" },
      value.endsWith("\n") ? "full right\n" : "full right",
    );
    expect(screen.queryByRole("alertdialog")).toBeNull();
  },
);
it("labels a rebase base and replayed commit accurately and disables writes while busy", () => {
  render(
    <ConflictPanel
      sides={sides}
      text={text}
      disabled
      accept={() => {}}
      state={{
        kind: "rebase",
        head: "head",
        other: "other",
        token: "operation",
        conflicts: [],
        canContinue: false,
        canAbort: true,
        diagnostic: null,
      }}
    />,
  );
  expect(screen.getByText("Rebase base head")).toBeTruthy();
  expect(screen.getByText("Replayed commit other")).toBeTruthy();
  expect(
    screen.getByRole<HTMLButtonElement>("button", {
      name: "Accept right block",
    }).disabled,
  ).toBe(true);
});
