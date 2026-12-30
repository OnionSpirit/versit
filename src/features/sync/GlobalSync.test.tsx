import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render as renderView,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactElement } from "react";
import { GlobalSync } from "./GlobalSync";
import { history } from "../../ipc/history";
import { repositories } from "../../ipc/repository";
import { sync } from "../../ipc/sync";
import { dismissBatch } from "./batch";

const roots = ["root", "child"].map((repoId) => ({
  repoId,
  path: repoId === "root" ? "/repo" : "/repo/child",
  generation: "1",
  head: "abc",
  branch: "main",
  files: [],
}));
const project = { repoId: "p", roots, warnings: [] };
beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.removeAttribute("open");
    },
  });
  vi.spyOn(history, "branches").mockResolvedValue([]);
  vi.spyOn(sync, "list").mockResolvedValue([
    {
      name: "origin",
      token: "t",
      url: "local",
      pushUrl: "local",
      usable: true,
    },
  ]);
  vi.spyOn(repositories, "refresh").mockResolvedValue(project);
});
afterEach(() => {
  cleanup();
  dismissBatch("p");
  vi.restoreAllMocks();
});
let currentView: ReturnType<typeof renderView>;
let currentElement: ReactElement;
function render(element: ReactElement) {
  currentElement = element;
  currentView = renderView(element);
  return currentView;
}
function click(name: string | RegExp) {
  if (name === "Sync") {
    currentView.rerender(currentElement);
    return;
  }
  if (name === "Minimize" || name === "Close") {
    currentView.rerender(
      <GlobalSync
        project={project}
        update={vi.fn()}
        disabled={false}
        inactive
      />,
    );
    return;
  }
  fireEvent.click(screen.getByRole("button", { name }));
}
it("keeps a running batch and its result when closed, without replay", async () => {
  let finish!: () => void;
  const change = vi.spyOn(sync, "change").mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  render(<GlobalSync project={project} update={vi.fn()} disabled={false} />);
  click("Sync");
  click("Fetch");
  expect(
    (screen.getByRole("button", { name: /Review Fetch/ }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  fireEvent.click(screen.getByLabelText("Include child"));
  expect(screen.getByText(/Preview only/)).toBeTruthy();
  click(/Review Fetch/);
  fireEvent.click(await screen.findByRole("button", { name: /Confirm Fetch/ }));
  await waitFor(() => expect(change).toHaveBeenCalledTimes(1));
  expect(change.mock.calls[0][0]).toBe(roots[1]);
  click("Close");
  click("Sync");
  expect(
    screen.getByRole("button", { name: "Fetch" }).getAttribute("aria-busy"),
  ).toBe("true");
  click("Minimize");
  finish();
  click("Sync");
  await screen.findByText(/1 of 1 succeeded/);
  expect(change).toHaveBeenCalledTimes(1);
});
it("separates pull strategies and requires resetting stale configuration", async () => {
  const update = vi.fn();
  const view = render(
    <GlobalSync project={project} update={update} disabled={false} />,
  );
  click("Sync");
  click("Pull");
  fireEvent.change(await screen.findByLabelText("Pull strategy"), {
    target: { value: "merge" },
  });
  click(/child main/);
  expect(
    ((await screen.findByLabelText("Pull strategy")) as HTMLSelectElement)
      .value,
  ).toBe("");
  click(/repo main/);
  expect(
    ((await screen.findByLabelText("Pull strategy")) as HTMLSelectElement)
      .value,
  ).toBe("merge");
  view.rerender(
    <GlobalSync
      project={{
        ...project,
        roots: [{ ...roots[0], generation: "2" }, roots[1]],
      }}
      update={update}
      disabled={false}
    />,
  );
  expect(screen.queryByLabelText("Pull strategy")).toBeNull();
  click("Reset settings");
  expect(
    ((await screen.findByLabelText("Pull strategy")) as HTMLSelectElement)
      .value,
  ).toBe("");
});

it("rechecks the project on restore without losing inputs or reusing a review", async () => {
  const update = vi.fn();
  render(<GlobalSync project={project} update={update} disabled={false} />);
  click("Sync");
  click("Pull");
  fireEvent.change(await screen.findByLabelText("Pull strategy"), {
    target: { value: "merge" },
  });
  fireEvent.click(screen.getByLabelText("Include repo"));
  click("Minimize");
  click("Sync");
  await waitFor(() => expect(repositories.refresh).toHaveBeenCalledWith("p"));
  expect(
    ((await screen.findByLabelText("Pull strategy")) as HTMLSelectElement)
      .value,
  ).toBe("merge");
  expect(
    (screen.getByLabelText("Include repo") as HTMLInputElement).checked,
  ).toBe(true);
  click("Close");
  click("Sync");
  expect(
    (screen.getByLabelText("Include repo") as HTMLInputElement).checked,
  ).toBe(true);
  expect(screen.queryByLabelText("Pull strategy")).toBeTruthy();
});

it("blocks stale confirmations and retries a failed resume without running Git", async () => {
  const change = vi.spyOn(sync, "change").mockResolvedValue();
  render(<GlobalSync project={project} update={vi.fn()} disabled={false} />);
  click("Sync");
  click("Fetch");
  fireEvent.click(screen.getByLabelText("Include repo"));
  click(/Review Fetch/);
  await screen.findByRole("button", { name: /Confirm Fetch/ });
  click("Minimize");
  vi.mocked(repositories.refresh).mockRejectedValueOnce(
    new Error("Cannot refresh"),
  );
  click("Sync");
  await screen.findByText(/Cannot refresh/);
  expect(screen.queryByRole("button", { name: /Confirm Fetch/ })).toBeNull();
  expect(
    (screen.getByRole("button", { name: /Preparing/ }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  click("Retry refresh");
  await screen.findByRole("button", { name: /Review Fetch/ });
  expect(change).not.toHaveBeenCalled();
});

it("keeps the review content mounted but requires a fresh review after minimize", async () => {
  const change = vi.spyOn(sync, "change").mockResolvedValue();
  render(<GlobalSync project={project} update={vi.fn()} disabled={false} />);
  click("Sync");
  click("Fetch");
  fireEvent.click(screen.getByLabelText("Include repo"));
  click(/Review Fetch/);
  const review = await screen.findByText("Review selected repositories");
  click("Minimize");
  click("Sync");
  await waitFor(() => expect(repositories.refresh).toHaveBeenCalledOnce());
  expect(screen.getByText("Review selected repositories")).toBe(review);
  expect(screen.queryByRole("button", { name: /Confirm Fetch/ })).toBeNull();
  click(/Review Fetch/);
  await screen.findByRole("button", { name: /Confirm Fetch/ });
  expect(change).not.toHaveBeenCalled();
});
it("uses a named workspace with icon operations and hides without a dialog", async () => {
  render(<GlobalSync project={project} update={vi.fn()} disabled={false} />);
  click("Sync");
  const dialog = screen.getByRole("region", { name: "Sync" });
  expect(dialog.querySelector(".sync-heading h2")).toBeNull();
  const operations = dialog.querySelector(".sync-heading.batch-actions");
  expect(operations?.querySelectorAll("button")).toHaveLength(7);
  expect(
    Array.from(operations!.querySelectorAll("button")).map(
      (button) => button.dataset.operationKind,
    ),
  ).toEqual(["push", "update", "commit", "fetch", "pull", "rebase", "merge"]);
  expect(operations?.querySelector(".attached-tab,.attached-join")).toBeNull();
  click("Fetch");
  expect(
    operations
      ?.querySelector("[aria-pressed=true]")
      ?.getAttribute("aria-label"),
  ).toBe("Fetch");
  click("Close");
  expect(screen.queryByRole("region", { name: "Sync" })).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("shows a branch-specific preview independently of the checked repositories", async () => {
  const local = {
    name: "topic",
    refName: "refs/heads/topic",
    oid: "def",
    kind: "local" as const,
    current: false,
    upstream: "refs/remotes/origin/release",
  };
  vi.mocked(history.branches).mockResolvedValue([
    {
      ...local,
      name: "main",
      refName: "refs/heads/main",
      oid: "abc",
      current: true,
      upstream: null,
    },
    local,
    {
      name: "origin/release",
      refName: "refs/remotes/origin/release",
      oid: "base",
      kind: "remote",
      current: false,
    },
  ]);
  const range = vi.spyOn(sync, "range").mockResolvedValue({
    ahead: 1,
    behind: 0,
    commits: [
      {
        oid: "def",
        subject: "Topic work",
        author: "Test",
        email: "",
        timestamp: 1,
        parents: ["base"],
        refs: [],
      },
    ],
    truncated: false,
  });
  vi.spyOn(history, "details").mockResolvedValue({
    message: "Topic work",
    files: [{ id: "f", path: "src/example.rs", oldPath: null, status: "A" }],
  });
  const remotePreview = vi.spyOn(sync, "preview").mockResolvedValue({
    remote: "origin",
    branch: "release",
    url: "local",
    head: "def",
    previous: "base",
    commits: [],
    truncated: false,
    force: false,
    token: "verified",
    upToDate: false,
  });
  const change = vi.spyOn(sync, "change").mockResolvedValue();
  const view = render(
    <GlobalSync project={project} update={vi.fn()} disabled={false} />,
  );
  const localSelect = await screen.findByLabelText("Local branch");
  expect(
    localSelect.querySelector('option[aria-current="true"]')?.textContent,
  ).toContain("✓ main");
  fireEvent.change(localSelect, {
    target: { value: "topic" },
  });
  expect((screen.getByLabelText("Upstream") as HTMLInputElement).value).toBe(
    "release",
  );
  await screen.findByText("example.rs");
  expect(range).toHaveBeenCalledWith(roots[0], "def", "base", false);
  expect(
    view.container.querySelector(".batch-body > aside .outgoing-row"),
  ).toBeTruthy();
  expect(
    view.container.querySelector(".batch-main > .transfer-target"),
  ).toBeTruthy();
  expect(
    view.container.querySelector(".batch-main > .outgoing-tree .changes-tree"),
  ).toBeTruthy();
  expect(remotePreview).not.toHaveBeenCalled();
  expect(
    (screen.getByLabelText("Include repo") as HTMLInputElement).checked,
  ).toBe(false);
  click(/child main/);
  await waitFor(() =>
    expect(
      (screen.getByLabelText("Local branch") as HTMLSelectElement).value,
    ).toBe("main"),
  );
  expect(screen.queryByText("example.rs")).toBeNull();
  click(/repo topic/);
  await screen.findByText("example.rs");
  fireEvent.click(screen.getByLabelText("Include repo"));
  click(/Review Push/);
  await screen.findByRole("button", { name: /Confirm Push/ });
  expect(remotePreview).toHaveBeenCalledWith(
    roots[0],
    expect.objectContaining({ name: "origin" }),
    "release",
    expect.any(String),
    false,
    "topic",
  );
  expect(change).not.toHaveBeenCalled();
  click(/Confirm Push/);
  await screen.findByText(/1 of 1 succeeded/);
  expect(change).toHaveBeenCalledWith(
    roots[0],
    expect.objectContaining({
      kind: "push",
      source: "topic",
      branch: "release",
      token: "verified",
    }),
    expect.any(String),
  );
});
