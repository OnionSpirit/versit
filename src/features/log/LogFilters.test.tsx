import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LogFilters } from "./LogFilters";
afterEach(cleanup);
const empty = { search: "", author: "", path: "", since: "", until: "" };
it("keeps filters collapsed and reports active filters without losing the current HEAD of the repository", () => {
  const change = vi.fn();
  render(
    <LogFilters
      head="abcdef1234567890"
      query={{ ...empty, author: "Ivan" }}
      onReset={vi.fn()}
      onChange={change}
    />,
  );
  expect(screen.queryByLabelText("Author")).toBeNull();
  expect(screen.getByText("HEAD abcdef12").dataset.hint).toContain(
    "abcdef1234567890",
  );

  expect(screen.getByLabelText("1 active filter")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Filters" }));
  fireEvent.change(screen.getByLabelText("File path"), {
    target: { value: "src/" },
  });
  expect(change).toHaveBeenCalledWith("path", "src/");
  fireEvent.keyDown(screen.getByLabelText("File path"), { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "Filters" }),
  );
});
it("selects a date with keyboard navigation across a leap-day month boundary", () => {
  const change = vi.fn();
  render(
    <LogFilters
      query={{ ...empty, since: "2024-02-29" }}
      onReset={vi.fn()}
      onChange={change}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Filters" }));
  fireEvent.click(screen.getByRole("button", { name: "Since" }));
  expect(document.activeElement?.getAttribute("data-day")).toBe("2024-02-29");
  fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" });
  expect(document.activeElement?.getAttribute("data-day")).toBe("2024-03-01");
  fireEvent.click(document.activeElement!);
  expect(change).not.toHaveBeenCalled();
  expect(
    (screen.getByRole("textbox", { name: "Date" }) as HTMLInputElement).value,
  ).toBe("01.03.2024");
  fireEvent.click(screen.getByRole("button", { name: "Apply date" }));
  expect(change).toHaveBeenCalledWith("since", "2024-03-01");
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "Since" }),
  );
});
it.each(["Since", "Until"] as const)(
  "keeps clicked %s dates in the draft until Apply date",
  (name) => {
    const change = vi.fn();
    render(
      <LogFilters
        query={{ ...empty, since: "2024-02-29", until: "2024-02-29" }}
        onReset={vi.fn()}
        onChange={change}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    fireEvent.click(screen.getByRole("button", { name }));
    fireEvent.click(
      screen.getByRole("button", { name: "Wednesday, February 28, 2024" }),
    );
    const input = screen.getByRole("textbox", {
      name: "Date",
    }) as HTMLInputElement;
    expect(input.value).toBe("28.02.2024");
    expect(
      screen
        .getByRole("button", { name: "Wednesday, February 28, 2024" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    fireEvent.click(
      screen.getByRole("button", { name: "Tuesday, February 27, 2024" }),
    );
    expect(input.value).toBe("27.02.2024");
    expect(change).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name }));
    fireEvent.click(screen.getByRole("button", { name }));
    expect(
      (screen.getByRole("textbox", { name: "Date" }) as HTMLInputElement).value,
    ).toBe("29.02.2024");
    fireEvent.click(
      screen.getByRole("button", { name: "Wednesday, February 28, 2024" }),
    );
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(change).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name }));
    expect(
      (screen.getByRole("textbox", { name: "Date" }) as HTMLInputElement).value,
    ).toBe("29.02.2024");
    fireEvent.click(
      screen.getByRole("button", { name: "Friday, March 1, 2024" }),
    );
    expect(change).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Apply date" }));
    expect(change).toHaveBeenCalledExactlyOnceWith(
      name.toLowerCase(),
      "2024-03-01",
    );
    expect(document.activeElement).toBe(screen.getByRole("button", { name }));
  },
);
it("clears dates and returns from calendar on Escape without closing filters", () => {
  function View() {
    const [query, setQuery] = useState({ ...empty, until: "2025-01-03" });
    return (
      <LogFilters
        query={query}
        onReset={() => setQuery({ ...empty })}
        onChange={(key, value) =>
          setQuery((previous) => ({ ...previous, [key]: value }))
        }
      />
    );
  }
  render(<View />);
  fireEvent.click(screen.getByRole("button", { name: "Filters" }));
  fireEvent.click(screen.getByRole("button", { name: "Until" }));
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(screen.getByRole("dialog")).toBeTruthy();
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "Until" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Until" }));
  fireEvent.click(screen.getByRole("button", { name: "Clear date" }));
  expect(screen.getAllByText("Any date")).toHaveLength(2);
});

it("offers only Today and Clear date in the calendar footer and returns focus after choosing either action", () => {
  const change = vi.fn();
  render(
    <LogFilters
      query={{ ...empty, since: "2024-02-29", until: "2025-01-03" }}
      onReset={vi.fn()}
      onChange={change}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Filters" }));
  fireEvent.click(screen.getByRole("button", { name: "Since" }));
  const back = screen.getByRole("button", { name: "Back" });
  expect(back.closest(".log-calendar-actions")).toBeNull();
  const today = screen.getByRole("button", { name: "Today" });
  expect(today.parentElement?.querySelectorAll("button")).toHaveLength(2);
  today.focus();
  fireEvent.click(today);
  const date = new Date();
  const localToday = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  expect(change).toHaveBeenLastCalledWith("since", localToday);
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "Since" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Until" }));
  const clear = screen.getByRole("button", { name: "Clear date" });
  clear.focus();
  fireEvent.keyDown(clear, { key: "Escape" });
  expect(change).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "Until" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Until" }));
  fireEvent.click(screen.getByRole("button", { name: "Clear date" }));
  expect(change).toHaveBeenLastCalledWith("until", "");
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "Until" }),
  );
});

it("returns from the calendar with Back and discards the edited date", () => {
  const change = vi.fn();
  render(
    <LogFilters
      query={{ ...empty, since: "2024-02-29", until: "2025-01-03" }}
      onChange={change}
      onReset={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Filters" }));
  for (const name of ["Since", "Until"]) {
    fireEvent.click(screen.getByRole("button", { name }));
    fireEvent.change(screen.getByRole("textbox", { name: "Date" }), {
      target: { value: "01032024" },
    });
    const back = screen.getByRole("button", { name: "Back" });
    back.focus();
    fireEvent.click(back);
    expect(change).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Commit filters" })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("button", { name }));
    fireEvent.click(screen.getByRole("button", { name }));
    expect(
      (screen.getByRole("textbox", { name: "Date" }) as HTMLInputElement).value,
    ).toBe(name === "Since" ? "29.02.2024" : "03.01.2025");
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
  }
});

it("previews a masked manual date without moving focus or submitting incomplete and invalid dates", () => {
  const change = vi.fn();
  render(
    <LogFilters
      query={{ ...empty, since: "2024-02-29" }}
      onReset={vi.fn()}
      onChange={change}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Filters" }));
  fireEvent.click(screen.getByRole("button", { name: "Since" }));
  const input = screen.getByRole("textbox", {
    name: "Date",
  }) as HTMLInputElement;
  input.focus();
  fireEvent.change(input, { target: { value: "3102" } });
  expect(input.value).toBe("31.02");
  expect(document.activeElement).toBe(input);
  fireEvent.keyDown(input, { key: "Enter" });
  expect(change).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: "31022024" } });
  expect(input.getAttribute("aria-invalid")).toBe("true");
  expect(
    (screen.getByRole("button", { name: "Apply date" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  fireEvent.change(input, { target: { value: "01032024" } });
  expect(input.value).toBe("01.03.2024");
  expect(screen.getByText("March 2024")).toBeTruthy();
  expect(document.activeElement).toBe(input);
  expect(
    screen
      .getByRole("button", { name: "Friday, March 1, 2024" })
      .getAttribute("aria-pressed"),
  ).toBe("true");
  expect(change).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: "Enter" });
  expect(change).toHaveBeenCalledWith("since", "2024-03-01");
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "Since" }),
  );
});
it("accepts a pasted ISO date, keeps editing local, and discards it on Escape", () => {
  const change = vi.fn();
  render(
    <LogFilters
      query={{ ...empty, until: "2025-01-03" }}
      onReset={vi.fn()}
      onChange={change}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Filters" }));
  fireEvent.click(screen.getByRole("button", { name: "Until" }));
  const input = screen.getByRole("textbox", {
    name: "Date",
  }) as HTMLInputElement;
  input.focus();
  fireEvent.paste(input, { clipboardData: { getData: () => "2024-02-29" } });
  expect(input.value).toBe("29.02.2024");
  expect(screen.getByText("February 2024")).toBeTruthy();
  expect(document.activeElement).toBe(input);
  fireEvent.keyDown(input, { key: "Escape" });
  expect(change).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "Until" }),
  );
});

it("leaves an unset date empty and keeps the draft while browsing months", () => {
  render(<LogFilters query={empty} onReset={vi.fn()} onChange={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Filters" }));
  fireEvent.click(screen.getByRole("button", { name: "Since" }));
  const field = screen.getByRole("textbox", {
    name: "Date",
  }) as HTMLInputElement;
  expect(field.value).toBe("");
  expect(
    (screen.getByRole("button", { name: "Apply date" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  field.focus();
  fireEvent.change(field, { target: { value: "01052024" } });
  const next = screen.getByRole("button", { name: "Next month" });
  next.focus();
  fireEvent.click(next);
  expect(screen.getByText("June 2024")).toBeTruthy();
  expect(document.activeElement).toBe(next);
  expect(field.value).toBe("01.05.2024");
});

it("distinguishes an unborn local HEAD from the common filters", () => {
  const props = { query: empty, onReset: vi.fn(), onChange: vi.fn() };
  const view = render(<LogFilters {...props} head={null} />);
  expect(screen.getByText("HEAD —")).toBeTruthy();
  view.rerender(<LogFilters {...props} />);
  expect(screen.queryByText(/HEAD/)).toBeNull();
});
