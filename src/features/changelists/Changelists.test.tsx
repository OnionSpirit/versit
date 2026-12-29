import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Changelists, type Selection } from "./Changelists";
import { storageKey } from "./model";
const root = {
  repoId: "repo",
  path: "/tmp/project",
  generation: "1",
  branch: "main",
  head: "abc",
  files: [
    { id: "one", path: "one.rs", xy: ".M", oldPath: null },
    { id: "two", path: "two.rs", xy: ".M", oldPath: null },
    { id: "new", path: "new.rs", xy: "??", oldPath: null },
  ],
};
let store: Map<string, string>;
beforeEach(() => {
  store = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
function Harness() {
  const [selected, setSelected] = useState<Record<string, Selection>>({});
  const [open, setOpen] = useState(false);
  return (
    <Changelists
      root={root}
      tabId="tab"
      onSelect={() => {}}
      selections={selected}
      onToggle={(ids, checked) =>
        setSelected((prev) => {
          const next = { ...prev };
          ids.forEach((id) => {
            if (checked) next[id] = "all";
            else delete next[id];
          });
          return next;
        })
      }
      disabled={false}
      untrackedOpen={open}
      onUntrackedOpen={setOpen}
    />
  );
}
it("selects only tracked files through a group and keeps untracked selections explicit", () => {
  render(<Harness />);
  expect(screen.queryByText("new.rs")).toBeNull();
  fireEvent.click(screen.getByLabelText("Include changelist Changes"));
  expect(
    (screen.getByLabelText("Include one.rs") as HTMLInputElement).checked,
  ).toBe(true);
  fireEvent.click(screen.getByText("Untracked Files"));
  expect(
    (screen.getByLabelText("Include new.rs") as HTMLInputElement).checked,
  ).toBe(false);
  fireEvent.click(screen.getByLabelText("Include one.rs"));
  expect(
    screen
      .getByLabelText("Include changelist Changes")
      .getAttribute("aria-checked"),
  ).toBe("mixed");
});
it("creates active lists, moves paths and safely deletes lists while persisting only grouping", () => {
  render(<Harness />);
  fireEvent.click(screen.getByText("New changelist"));
  fireEvent.change(screen.getByLabelText("Changelist name"), {
    target: { value: "Refactor" },
  });
  fireEvent.click(screen.getByText("Save"));
  fireEvent.change(screen.getByLabelText("Changelist for one.rs"), {
    target: {
      value: JSON.parse(store.get(storageKey(root.path))!).lists[1].id,
    },
  });
  fireEvent.click(screen.getByLabelText("Configure Refactor"));
  fireEvent.click(screen.getByText("Set active"));
  fireEvent.click(screen.getByLabelText("Configure Refactor"));
  fireEvent.click(screen.getByText("Delete and move files to Changes"));
  expect(screen.getByText("one.rs")).toBeTruthy();
  const saved = JSON.parse(store.get(storageKey(root.path))!);
  expect(saved.lists).toEqual([{ id: "default", name: "Changes" }]);
  expect(saved.paths["one.rs"]).toBe("default");
  expect(saved).not.toHaveProperty("selections");
});
it("marks partial hunk selections without persisting patch contents", () => {
  render(
    <Changelists
      root={root}
      tabId="tab"
      onSelect={() => {}}
      selections={{
        one: { layer: "unstaged", indices: [0], patch: "private content" },
      }}
      onToggle={() => {}}
      disabled={false}
      untrackedOpen={false}
      onUntrackedOpen={() => {}}
    />,
  );
  expect(
    screen.getByLabelText("Include one.rs").getAttribute("aria-checked"),
  ).toBe("mixed");
  expect(
    screen
      .getByLabelText("Include changelist Changes")
      .getAttribute("aria-checked"),
  ).toBe("mixed");
  expect(store.get(storageKey(root.path))).not.toContain("private content");
});
it("uses English action labels without altering non-English paths", () => {
  const path = "Документы/план изменений.md";
  render(
    <Changelists
      root={{ ...root, files: [{ ...root.files[0], path }] }}
      tabId="language"
      onSelect={() => {}}
      selections={{}}
      onToggle={() => {}}
      disabled={false}
      untrackedOpen={false}
      onUntrackedOpen={() => {}}
    />,
  );
  expect(
    screen.getByRole("checkbox", { name: "Include " + path }),
  ).toBeTruthy();
  fireEvent.click(screen.getByText("New changelist"));
  fireEvent.change(screen.getByLabelText("Changelist name"), {
    target: { value: "Проверка" },
  });
  fireEvent.click(screen.getByText("Save"));
  expect(screen.getByLabelText("Changelist for " + path)).toBeTruthy();
  expect(screen.getAllByText("Проверка").length).toBeGreaterThan(0);
});
