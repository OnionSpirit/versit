import { vi, afterEach, expect, it } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { BranchSourceList } from "./BranchSourceList";
import type { Branch } from "../ipc/history";
afterEach(() => {
  cleanup();
  document.documentElement.style.removeProperty("--radius-medium");
});
const branches: Branch[] = [
  {
    name: "topic",
    refName: "refs/heads/topic",
    kind: "local",
    oid: "a",
    current: true,
  },
  {
    name: "origin/topic",
    refName: "refs/remotes/origin/topic",
    kind: "remote",
    oid: "a",
    current: false,
  },
  {
    name: "other/unique",
    refName: "refs/remotes/other/unique",
    kind: "remote",
    oid: "b",
    current: false,
  },
];
const view = (query: string) => (
  <BranchSourceList
    branches={branches.filter((branch) => branch.name.includes(query))}
    query={query}
    renderBranch={(branch) => <span key={branch.refName}>{branch.name}</span>}
  />
);
it("draws its capsule and dividers using the inherited shared radius", () => {
  document.documentElement.style.setProperty("--radius-medium", "6px");
  render(view(""));
  expect(
    document.querySelector(".branch-source-divider rect")?.getAttribute("rx"),
  ).toBe("6");
  expect(
    document.querySelector(".branch-source-divider path")?.getAttribute("d"),
  ).toContain("V26");
});
it("toggles source, searches both remotes and resets on changed search", () => {
  const { rerender } = render(view(""));
  expect(screen.getByText("topic")).toBeTruthy();
  expect(screen.queryByText("origin/topic")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Remote" }));
  expect(screen.getByText("other/unique")).toBeTruthy();
  rerender(view("unique"));
  expect(
    (screen.getByRole("button", { name: "Local" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  expect(
    screen.getByRole("button", { name: "Remote" }).getAttribute("aria-pressed"),
  ).toBe("true");
  rerender(view("missing"));
  expect(screen.getByText("No branches")).toBeTruthy();
  expect(screen.queryByText("other/unique")).toBeNull();
  rerender(view("topic"));
  expect(
    screen.getByRole("button", { name: "Local" }).getAttribute("aria-pressed"),
  ).toBe("true");
  rerender(view(""));
  expect(
    (screen.getByRole("button", { name: "Remote" }) as HTMLButtonElement)
      .disabled,
  ).toBe(false);
});
it("reverses the rounded divider and keeps a closed capsule separate from its list", () => {
  render(view(""));
  const list = document.querySelector(".branch-source-list")!;
  const path = () =>
    Array.from(document.querySelectorAll(".branch-source-divider path"))
      .map((path) => path.getAttribute("d"))
      .join(" ");
  const local = path();
  expect(list.getAttribute("data-source")).toBe("local");
  expect(list.querySelector(".branch-source-results")?.textContent).toBe(
    "topic",
  );
  fireEvent.click(screen.getByRole("button", { name: "Remote" }));
  expect(list.getAttribute("data-source")).toBe("remote");
  expect(path()).not.toBe(local);
  expect(list.querySelector(".branch-source-results")?.textContent).toContain(
    "origin/topic",
  );
  expect(list.querySelector(".attached-join")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Local" }));
  expect(path()).toBe(local);
});
it("switches between recent and starred branches using the same divided control", () => {
  render(
    <BranchSourceList
      branches={[]}
      query=""
      saved={{ recent: [branches[0]], favorites: [branches[1]] }}
      prefer="recent"
      renderBranch={(branch) => <span>{branch.name}</span>}
    />,
  );
  expect(screen.getByText("topic")).toBeTruthy();
  expect(screen.queryByText("origin/topic")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Favorites" }));
  expect(screen.getByText("origin/topic")).toBeTruthy();
  expect(screen.queryByText("topic")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Recent" }));
  expect(screen.getByText("topic")).toBeTruthy();
});

it("offers all four sources in order and keeps saved branches in their normal source", () => {
  render(
    <BranchSourceList
      branches={branches}
      query=""
      prefer="local"
      saved={{ recent: [branches[0]], favorites: [branches[1]] }}
      renderBranch={(b) => <span key={b.refName}>{b.name}</span>}
    />,
  );
  expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual([
    "Recent",
    "Favorites",
    "Local",
    "Remote",
  ]);
  fireEvent.click(screen.getByRole("button", { name: "Recent" }));
  expect(screen.getByText("topic")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Local" }));
  expect(screen.getByText("topic")).toBeTruthy();
});

it("reveals one name beside the icon after a sustained hover without pinning the selection", () => {
  vi.useFakeTimers();
  try {
    render(view(""));
    const local = screen.getByRole("button", { name: "Local" });
    const remote = screen.getByRole("button", { name: "Remote" });
    expect(local.querySelector(".lucide-monitor")).toBeTruthy();
    expect(remote.querySelector("svg")).toBeTruthy();
    const expanded = () =>
      document.querySelector(".branch-source-pill [data-revealed]");
    fireEvent.pointerEnter(local);
    act(() => vi.advanceTimersByTime(600));
    fireEvent.pointerLeave(local);
    fireEvent.pointerEnter(remote);
    act(() => vi.advanceTimersByTime(699));
    expect(expanded()).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(expanded()).toBe(remote);
    expect(remote.querySelector("svg")).toBeTruthy();
    fireEvent.click(remote);
    fireEvent.pointerLeave(remote);
    expect(expanded()).toBeNull();
    expect(remote.getAttribute("aria-pressed")).toBe("true");
  } finally {
    vi.useRealTimers();
  }
});
