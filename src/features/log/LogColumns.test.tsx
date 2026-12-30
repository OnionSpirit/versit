import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { CommitLabels, LogColumns } from "./LogColumns";
import { LogView } from "./LogView";
import { logTracks, moveColumn, useLogColumns } from "./logColumnLayout";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it.each([1, 2, 32, 80])(
  "keeps %i graph lanes at their natural width even in a narrow island",
  (lanes) => {
    const names = ["Commit message", "Author", "Date"] as const;
    const limits = [128, 80, 55];
    const graph = 20 + (lanes - 1) * 17;
    for (const width of [0, 100, 205, 780, 2400]) {
      const layout = logTracks(names, width, lanes, limits);
      expect(layout.graph).toBe(graph);
      expect(layout.minimum).toBe(graph + 263);
      expect(
        layout.widths.reduce((sum, size) => sum + size, graph),
      ).toBeCloseTo(Math.max(width, graph + 263));
      expect(layout.widths.every((size, index) => size >= limits[index])).toBe(
        true,
      );
    }
  },
);

it.each([
  { mode: "local", names: ["Commit message", "Author", "Date"] },
  { mode: "common", names: ["Commit message", "Author", "Date"] },
  {
    mode: "all",
    names: ["Commit message", "Revision", "Author", "Date"],
  },
  { mode: "partial", names: ["Author", "Date"] },
] as const)(
  "keeps $mode columns inside a resized island and clamps only the adjacent pair",
  ({ names }) => {
    const measured = names.map((name) => name.length * 8 + 20);
    const minimum = measured.reduce((total, value) => total + value, 0);
    for (const width of [208, 260, 480, 1120]) {
      const initial = logTracks(names, width, 4, measured);
      expect(initial.limits).toEqual(measured);
      for (const delta of [-Infinity, -12, 12, Infinity]) {
        for (let index = 0; index < names.length - 1; index++) {
          const shares = moveColumn(initial, index, delta);
          const resized = logTracks(names, width, 4, measured, shares);
          expect(
            resized.widths.reduce((sum, w) => sum + w, resized.graph),
          ).toBeCloseTo(Math.max(width, initial.graph + minimum));
          resized.widths.forEach((value, i) => {
            expect(value).toBeGreaterThanOrEqual(resized.limits[i]);
            if (i !== index && i !== index + 1)
              expect(value).toBeCloseTo(initial.widths[i]);
          });
          if (delta === -Infinity)
            expect(resized.widths[index]).toBeCloseTo(initial.limits[index]);
          if (delta === Infinity)
            expect(resized.widths[index + 1]).toBeCloseTo(
              initial.limits[index + 1],
            );
          const narrow = logTracks(names, 210, 8, measured, shares);
          narrow.widths.forEach((w, i) =>
            expect(w).toBeGreaterThanOrEqual(narrow.limits[i]),
          );
        }
      }
    }
  },
);

it("retains widths across timeline changes and resets them on double-click", () => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(780);
  function Timeline({ revision }: { revision: number }) {
    const columns = useLogColumns();
    return (
      <LogColumns
        key={revision}
        count={3}
        lanes={2}
        columns={columns}
        list={{ current: null }}
      >
        <button>A commit</button>
      </LogColumns>
    );
  }
  const view = render(<Timeline revision={1} />);
  const handle = () =>
    screen.getByRole("separator", {
      name: "Resize Commit message and Author columns",
    });
  const width = () => Number(handle().getAttribute("aria-valuenow"));
  const initial = width();
  fireEvent.keyDown(handle(), { key: "ArrowRight" });
  expect(width()).toBe(initial + 12);
  view.rerender(<Timeline revision={2} />);
  expect(width()).toBe(initial + 12);
  fireEvent.keyDown(handle(), { key: "Home" });
  expect(width()).toBe(Number(handle().getAttribute("aria-valuemin")));
  fireEvent.keyDown(handle(), { key: "End" });
  expect(width()).toBe(Number(handle().getAttribute("aria-valuemax")));
  fireEvent.doubleClick(handle());
  expect(width()).toBe(initial);
});

it("scrolls the list over a divider without resizing the columns", () => {
  const list = { current: null as HTMLDivElement | null };
  function Timeline() {
    const columns = useLogColumns();
    return <LogColumns count={20} lanes={1} columns={columns} list={list} />;
  }
  render(<Timeline />);
  const grip = screen.getAllByRole("separator")[0];
  const width = grip.getAttribute("aria-valuenow");
  fireEvent.wheel(grip, { deltaY: 52 });
  expect(list.current!.scrollTop).toBe(52);
  fireEvent.wheel(grip, { deltaY: -1, deltaMode: WheelEvent.DOM_DELTA_LINE });
  expect(list.current!.scrollTop).toBe(18);
  fireEvent.wheel(grip, { deltaY: 100, ctrlKey: true });
  expect(list.current!.scrollTop).toBe(18);
  expect(grip.getAttribute("aria-valuenow")).toBe(width);
});

it("keeps the assigned width and field order when a moved column is hidden and shown", () => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(740);
  function Timeline() {
    const columns = useLogColumns();
    return (
      <>
        <LogView {...columns} />
        <LogColumns
          count={1}
          lanes={1}
          columns={columns}
          list={{ current: null }}
        >
          <button className="log-row">
            <CommitLabels
              visible={columns.visible}
              commit={{
                oid: "a18bd729",
                author: "Lena",
                subject: "Add cache",
                timestamp: 0,
                email: "",
                parents: [],
                refs: [],
              }}
            />
          </button>
        </LogColumns>
      </>
    );
  }
  render(<Timeline />);
  const fields = () =>
    Array.from(
      document.querySelectorAll(".log-row .scroll-track"),
      (el) => el.textContent,
    );
  const firstGrip = screen.getAllByRole("separator")[0];
  fireEvent.keyDown(firstGrip, { key: "ArrowRight" });
  const width = firstGrip.getAttribute("aria-valuenow");
  const message = screen.getByRole("group", { name: "Commit message column" });
  fireEvent.keyDown(message, { key: "ArrowRight", shiftKey: true });
  expect(document.activeElement).toBe(message);
  expect(fields().slice(0, 2)).toEqual(["Lena", "Add cache"]);
  fireEvent.click(screen.getByRole("button", { name: "View" }));
  expect(
    screen.queryByRole("menuitemcheckbox", { name: "Repository" }),
  ).toBeNull();
  expect(screen.queryByRole("group", { name: "Repository column" })).toBeNull();
  const eye = screen.getByRole("menuitemcheckbox", { name: "Commit message" });
  expect(eye).toBe(screen.getAllByRole("menuitemcheckbox")[0]);
  fireEvent.click(eye);
  expect(fields()[0]).toBe("Lena");
  fireEvent.click(eye);
  expect(fields().slice(0, 2)).toEqual(["Lena", "Add cache"]);
  expect(
    screen.getAllByRole("separator")[1].getAttribute("aria-valuenow"),
  ).toBe(width);
});

it("keeps full measured titles when the pane is too narrow and after reordering", () => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(205);
  const lengths: Record<string, number> = {
    "Commit message": 128,
    Author: 80,
    Date: 55,
  };
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(
    function (this: HTMLElement) {
      return this.classList.contains("log-column-title")
        ? lengths[this.textContent!]
        : 205;
    },
  );
  function Local() {
    const columns = useLogColumns();
    return (
      <LogColumns
        count={1}
        lanes={1}
        columns={columns}
        list={{ current: null }}
      />
    );
  }
  render(<Local />);
  const labels = () =>
    [...document.querySelectorAll(".log-column-name")].map(
      (node) => node.textContent,
    );
  const { style } = document.querySelector<HTMLElement>(".log-columns")!;
  const tracks = () => style.getPropertyValue("--log-tracks");
  expect(labels()).toEqual(["Commit message", "Author", "Date"]);
  expect(style.getPropertyValue("--log-graph")).toBe("20px");
  expect(tracks()).toBe("128px 80px 55px");
  const separator = screen.getAllByRole("separator")[0];
  expect(separator.style.gridColumn).toBe("2");
  expect(separator.getAttribute("aria-valuemin")).toBe("128");
  fireEvent.keyDown(separator, { key: "Home" });
  expect(tracks()).toBe("128px 80px 55px");
  fireEvent.keyDown(
    screen.getByRole("group", { name: "Commit message column" }),
    { key: "ArrowRight", shiftKey: true },
  );
  expect(tracks()).toBe("80px 128px 55px");
});
