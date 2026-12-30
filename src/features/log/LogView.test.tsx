import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { LogView, type LogColumn } from "./LogView";

afterEach(cleanup);

const columns: readonly LogColumn[] = [
  "Commit message",
  "Revision",
  "Author",
  "Date",
];

function Example() {
  const [visible, setVisible] = useState<readonly LogColumn[]>(columns);
  return (
    <LogView
      columns={columns}
      visible={visible}
      onToggle={(column) =>
        setVisible((current) =>
          current.includes(column)
            ? current.filter((value) => value !== column)
            : [...current, column],
        )
      }
    />
  );
}

it("keeps columns in their supplied order while toggling visibility in place", () => {
  render(<Example />);
  const trigger = screen.getByRole("button", { name: "View" });
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  expect(screen.queryByRole("menu")).toBeNull();
  fireEvent.click(trigger);
  const author = screen.getByRole("menuitemcheckbox", { name: "Author" });
  expect(author.getAttribute("aria-checked")).toBe("true");
  expect(author.querySelector(".lucide-eye")).toBeTruthy();
  author.focus();
  fireEvent.click(author);
  expect(author.getAttribute("aria-checked")).toBe("false");
  expect(author.querySelector(".lucide-eye-off")).toBeTruthy();
  expect(document.activeElement).toBe(author);
  expect(
    screen.getAllByRole("menuitemcheckbox").map((row) => row.textContent),
  ).toEqual(columns);
  fireEvent.click(author);
  expect(author.getAttribute("aria-checked")).toBe("true");
  expect(screen.getByRole("menu", { name: "Log columns" })).toBeTruthy();
});

it("protects the final visible column and allows showing a hidden column", () => {
  const toggle = vi.fn();
  render(
    <LogView
      columns={columns}
      visible={["Commit message"]}
      onToggle={toggle}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "View" }));
  const message = screen.getByRole("menuitemcheckbox", {
    name: "Commit message",
  });
  expect(message.getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(message);
  expect(toggle).not.toHaveBeenCalled();
  const date = screen.getByRole("menuitemcheckbox", { name: "Date" });
  expect(date.getAttribute("aria-disabled")).toBe("false");
  fireEvent.click(date);
  expect(toggle).toHaveBeenCalledExactlyOnceWith("Date");
});

it("supports arrow navigation and restores trigger focus on Escape", () => {
  render(<LogView columns={columns} visible={columns} onToggle={vi.fn()} />);
  const trigger = screen.getByRole("button", { name: "View" });
  fireEvent.keyDown(trigger, { key: "ArrowUp" });
  const rows = screen.getAllByRole("menuitemcheckbox");
  expect(document.activeElement).toBe(rows[3]);
  fireEvent.keyDown(rows[3], { key: "ArrowDown" });
  expect(document.activeElement).toBe(rows[0]);
  fireEvent.keyDown(rows[0], { key: "End" });
  expect(document.activeElement).toBe(rows[3]);
  fireEvent.keyDown(rows[3], { key: "Home" });
  expect(document.activeElement).toBe(rows[0]);
  fireEvent.keyDown(rows[0], { key: "ArrowUp" });
  expect(document.activeElement).toBe(rows[3]);
  fireEvent.keyDown(rows[3], { key: "Escape" });
  expect(screen.queryByRole("menu")).toBeNull();
  expect(document.activeElement).toBe(trigger);
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  expect(document.activeElement).toBe(
    screen.getAllByRole("menuitemcheckbox")[0],
  );
});

it("closes on an outside pointer or focus leaving the menu", () => {
  render(
    <>
      <LogView columns={columns} visible={columns} onToggle={vi.fn()} />
      <button>Outside</button>
    </>,
  );
  const trigger = screen.getByRole("button", { name: "View" });
  const outside = screen.getByRole("button", { name: "Outside" });
  fireEvent.click(trigger);
  fireEvent.pointerDown(screen.getAllByRole("menuitemcheckbox")[0]);
  expect(screen.getByRole("menu")).toBeTruthy();
  fireEvent.pointerDown(outside);
  expect(screen.queryByRole("menu")).toBeNull();
  fireEvent.click(trigger);
  act(() => outside.focus());
  expect(screen.queryByRole("menu")).toBeNull();
});

it("uses only supplied columns for the final visible column guard", () => {
  const toggle = vi.fn();
  render(
    <LogView
      columns={["Commit message", "Author"]}
      visible={["Revision", "Author"]}
      onToggle={toggle}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "View" }));
  expect(
    screen.queryByRole("menuitemcheckbox", { name: "Repository" }),
  ).toBeNull();
  fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Author" }));
  expect(toggle).not.toHaveBeenCalled();
});
