import { shortcutKey } from "../../shared/shortcut";
import { BranchLabel } from "../../shared/BranchLabel";
import { createPortal } from "react-dom";
import { ErrorNotice, OperationNotice } from "../../shared/ErrorNotice";
import { Tooltip } from "../../shared/Tooltip";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useAttachedDropdown } from "../../shared/useAttachedDropdown";
import {
  ChevronDown,
  Folders,
  GitBranch,
  Search,
  Star,
  Copy,
  X,
  EyeOff,
  Eye,
  Plus,
} from "lucide-react";
import { history, type Branch } from "../../ipc/history";
import {
  repositories,
  errorText,
  type Project,
  type Snapshot,
  type RepositoryMetadata,
} from "../../ipc/repository";
import {
  type ActiveMenu,
  SideSubmenu,
  SideSubmenuGroup,
} from "../../shared/SideSubmenu";
import { repositoryName } from "../../repositoryView";
import {
  inSubmenuRegion,
  submenuPlacement,
} from "../../shared/submenuGeometry";
import { BranchSourceList } from "../../shared/BranchSourceList";
import "./log.css";
import "./branch-menu.css";

import {
  useBranchPreferences,
  writePreferences,
  savedFor,
  savedBranches,
  readPreferences,
} from "../../shared/branchPreferences";

export function BranchMenu({
  project,
  update,
  compact = false,
  disabled = false,
  onTracking,
}: {
  project: Project;
  update: (project: Project) => void;
  compact?: boolean;
  disabled?: boolean;
  onTracking?: (
    repoIds: string[],
    tracked: boolean,
    restoreDetached: string[],
  ) => Promise<void>;
}) {
  const preferences = useBranchPreferences();
  const preferenceRoots = project.repositories ?? project.roots;
  const [repoSearch, setRepoSearch] = useState("");
  const [stopped, setStopped] = useState<
    Record<string, { repoId: string; path: string; isRoot: boolean }>
  >({});
  const [selected, setSelected] = useState(() => new Set<string>());
  const selectionAnchor = useRef<string | null>(null);
  const trackingEnabled = !compact && !!project.repositories && !!onTracking;
  async function trackRepository(
    entry: { repoId: string; path: string; isRoot: boolean },
    tracked: boolean,
  ) {
    if (!onTracking || flight.current || disabled || entry.isRoot) return;
    flight.current = true;
    setBusy(true);
    setError("");
    try {
      const grouped = selected.has(entry.repoId);
      const changed = metadata.filter(
        (item) =>
          !item.isRoot &&
          (grouped
            ? selected.has(item.repoId)
            : item.repoId === entry.repoId) &&
          (item.tracked && !stopped[item.repoId]) !== tracked,
      );
      if (!changed.length) return;
      if (tracked && changed.some((item) => !item.available)) {
        throw new Error(
          "Some selected repositories are unavailable. Clear their selection and try again.",
        );
      }
      const ids = changed.map((item) => item.repoId);
      await onTracking(
        ids,
        tracked,
        tracked ? ids.filter((id) => stopped[id]) : [],
      );
      setStopped((previous) => {
        const next = { ...previous };
        for (const item of changed) {
          if (tracked) delete next[item.repoId];
          else next[item.repoId] = item;
        }
        return next;
      });
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      flight.current = false;
      setBusy(false);
    }
  }
  const compareRepositories = (
    a: { path: string; isRoot: boolean },
    b: { path: string; isRoot: boolean },
  ) =>
    Number(b.isRoot) - Number(a.isRoot) ||
    a.path.split("/").length - b.path.split("/").length ||
    a.path.localeCompare(b.path, "en");
  const metadata = project.repositories ?? [];
  const repoQuery = repoSearch.trim().toLocaleLowerCase();
  const matchesRepo = ({ path }: { path: string }) =>
    !repoQuery || repositoryName(path).toLocaleLowerCase().includes(repoQuery);
  const trackedEntries = (
    trackingEnabled
      ? [
          ...metadata.filter(
            (entry) => entry.tracked && !stopped[entry.repoId],
          ),
          ...Object.values(stopped),
        ].sort(compareRepositories)
      : project.roots.map((root, index) => ({
          repoId: root.repoId,
          path: root.path,
          isRoot: index === 0,
        }))
  ).filter(matchesRepo);
  const knownEntries = metadata
    .filter(
      (entry) => !entry.tracked && !stopped[entry.repoId] && matchesRepo(entry),
    )
    .sort(compareRepositories);
  const [notice, setNotice] = useState("");
  const [open, setOpen] = useState(false);
  const previousMetadata = useRef(project.repositories);
  useEffect(() => {
    const previous = previousMetadata.current;
    previousMetadata.current = project.repositories;
    if (!open || !trackingEnabled || !previous || !project.repositories) return;
    const metadata = project.repositories;
    setStopped((entries) => {
      const next = { ...entries };
      let changed = false;
      for (const old of previous) {
        const current = metadata.find((item) => item.repoId === old.repoId);
        if (old.tracked && current && !current.tracked && !next[old.repoId]) {
          next[old.repoId] = old;
          changed = true;
        }
        if (current?.tracked && next[old.repoId] && !old.tracked) {
          delete next[old.repoId];
          changed = true;
        }
      }
      return changed ? next : entries;
    });
  }, [open, project.repositories, trackingEnabled]);
  const [branches, setBranches] = useState<Record<string, Branch[]>>({});
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [remote, setRemote] = useState<{
    root: Snapshot;
    branch: Branch;
    known?: { branches: Branch[]; revision?: number };
  } | null>(null);
  const [localName, setLocalName] = useState("");
  const [create, setCreate] = useState<{
    root: Snapshot;
    branch: Branch;
    known: boolean;
  } | null>(null);
  const [createName, setCreateName] = useState("");
  const createDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (create) createDialog.current?.showModal();
  }, [create]);
  async function createBranch() {
    if (!create || !createName.trim() || flight.current || disabled) return;
    flight.current = true;
    setBusy(true);
    setError("");
    try {
      const change = create.known
        ? history.changeKnownBranch.bind(null, project.repoId)
        : history.changeBranch;
      await change(
        create.root.repoId,
        create.root.generation,
        create.root.head,
        create.root.branch,
        {
          kind: "create",
          name: createName.trim(),
          oid: create.branch.oid,
          switch: false,
        },
      );
      await changed();
      setCreate(null);
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      flight.current = false;
      setBusy(false);
    }
  }
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const submenu = useRef<ActiveMenu | null>(null);
  const flight = useRef(false);
  const [knownRefresh, setKnownRefresh] = useState(0);
  const fingerprint = JSON.stringify([
    knownRefresh,
    project.repoId,
    project.branchRevision,
    project.roots.map((root) => [root.repoId, root.head, root.branch]),
  ]);
  useLayoutEffect(() => {
    if (!open) return;
    if (dialog.current?.show) dialog.current.show();
    else dialog.current?.showModal();
  }, [open]);
  useAttachedDropdown(open && !compact, trigger, dialog, "left");
  useLayoutEffect(() => {
    const button = trigger.current;
    const popup = dialog.current;
    if (!open || !compact || !button || !popup) return;
    const position = () => {
      const placement = submenuPlacement(
        button.getBoundingClientRect(),
        popup.getBoundingClientRect(),
        window.innerWidth,
        window.innerHeight,
      );
      popup.style.left = placement.left + "px";
      popup.style.top = placement.top + "px";
    };
    position();
    popup.focus({ preventScroll: true });
    const observer = new ResizeObserver(position);
    observer.observe(button);
    observer.observe(popup);
    window.addEventListener("resize", position);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", position);
    };
  }, [open, compact]);
  useEffect(() => {
    if (!open) return;
    function outside(event: PointerEvent) {
      if (
        !dialog.current?.contains(event.target as Node) &&
        !trigger.current?.contains(event.target as Node) &&
        !dialog.current?.querySelector("dialog[open]")
      )
        close(false);
    }
    function pointerMove(event: PointerEvent) {
      const button = trigger.current;
      const popup = dialog.current;
      if (
        !button ||
        !popup ||
        popup.querySelector("dialog[open]") ||
        flight.current
      )
        return;
      if (
        popup.contains(event.target as Node) ||
        button.contains(event.target as Node) ||
        submenu.current?.protects({ x: event.clientX, y: event.clientY })
      )
        return;
      if (
        !inSubmenuRegion(
          { x: event.clientX, y: event.clientY },
          button.getBoundingClientRect(),
          popup.getBoundingClientRect(),
        )
      )
        close(false);
    }
    function escape(event: KeyboardEvent) {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !dialog.current?.querySelector("dialog[open]")
      ) {
        event.preventDefault();
        close();
      }
    }
    document.addEventListener("pointermove", pointerMove);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointermove", pointerMove);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    let live = true;
    setLoading(true);
    setLoadError("");
    setBranches({});
    void Promise.allSettled(
      project.roots.map(
        async (root) =>
          [root.repoId, await history.branches(root.repoId)] as const,
      ),
    ).then((results) => {
      if (!live) return;
      setBranches(
        Object.fromEntries(
          results.flatMap((result) =>
            result.status === "fulfilled" ? [result.value] : [],
          ),
        ),
      );
      if (results.some((result) => result.status === "rejected"))
        setLoadError("Could not load branches. Close the menu and try again.");
      setLoading(false);
    });
    return () => {
      live = false;
    };
  }, [open, fingerprint]);
  function close(restoreFocus = true) {
    if (flight.current) return;
    setRemote(null);
    setStopped({});
    setSelected(new Set());
    selectionAnchor.current = null;
    dialog.current?.close?.();
    setOpen(false);
    if (restoreFocus) trigger.current?.focus();
  }
  function savePreferences(
    root: Snapshot,
    change: (previous: { favorites: string[]; recent: string[] }) => {
      favorites: string[];
      recent: string[];
    },
  ) {
    const previous = { ...preferences, ...readPreferences() };
    const next = {
      ...previous,
      ["repo:" + root.repoId]: change(
        savedFor(previous, root, preferenceRoots),
      ),
    };
    writePreferences(next);
  }
  async function copyName(name: string) {
    try {
      await navigator.clipboard.writeText(name);
      setNotice("Branch name copied");
    } catch {
      setError("Could not copy the branch name.");
    }
  }
  async function changed() {
    setKnownRefresh((value) => value + 1);
    update(await repositories.refresh(project.repoId));
  }
  async function switchBranch(
    root: Snapshot,
    branch: Branch,
    known: boolean,
    remoteName?: string,
  ) {
    if (flight.current) return;
    // A branch action can disable or move the focused row to Recent.
    // Keep keyboard focus in the popup while Git refreshes that list.
    document.activeElement
      ?.closest<HTMLElement>(".side-submenu")
      ?.focus({ preventScroll: true });
    flight.current = true;
    setBusy(true);
    setError("");
    try {
      const change = known
        ? history.changeKnownBranch.bind(null, project.repoId)
        : history.changeBranch;
      await change(
        root.repoId,
        root.generation,
        root.head,
        root.branch,
        remoteName === undefined
          ? {
              kind: "switch",
              name: branch.name,
              oid: branch.oid,
            }
          : {
              kind: "checkoutRemote",
              name: remoteName.trim(),
              oid: branch.oid,
              remoteRef: branch.refName,
            },
      );
      const refName =
        remoteName === undefined
          ? branch.refName
          : "refs/heads/" + remoteName.trim();
      savePreferences(root, (previous) => ({
        ...previous,
        recent: [
          refName,
          ...previous.recent.filter((ref) => ref !== refName),
        ].slice(0, 5),
      }));
      await changed();
      setRemote(null);
    } catch (e) {
      setError(errorText(e));
      try {
        await changed();
      } catch (refreshError) {
        setError(errorText(e) + " " + errorText(refreshError));
      }
    } finally {
      flight.current = false;
      setBusy(false);
    }
  }
  const remoteStale = remote?.known
    ? remote.known.revision !== project.branchRevision ||
      !project.repositories?.some(
        (entry) =>
          entry.repoId === remote.root.repoId &&
          !entry.tracked &&
          entry.available,
      )
    : remote &&
      (!project.roots.some(
        (root) =>
          root.repoId === remote.root.repoId &&
          root.generation === remote.root.generation,
      ) ||
        !branches[remote.root.repoId]?.some(
          (branch) =>
            branch.refName === remote.branch.refName &&
            branch.oid === remote.branch.oid,
        ));
  const nameExists =
    remote &&
    (remote.known?.branches ?? branches[remote.root.repoId])?.some(
      (branch) => branch.kind === "local" && branch.name === localName.trim(),
    );
  const remoteBlocked =
    busy ||
    disabled ||
    loading ||
    remoteStale ||
    !localName.trim() ||
    nameExists;
  function branchContents(
    root: Snapshot,
    availableBranches: Branch[],
    known: boolean,
    branchSearch = "",
  ) {
    const query = branchSearch.trim().toLocaleLowerCase();
    const list = availableBranches.filter(
      (branch) =>
        branch.kind !== "tag" &&
        (!query || branch.name.toLocaleLowerCase().includes(query)),
    );
    const saved = savedFor(preferences, root, preferenceRoots);
    const renderBranch = (branch: Branch) => (
      <div
        key={branch.refName}
        className="menu-row branch-menu-row"
        onKeyDown={(event) => {
          if (
            (event.ctrlKey || event.metaKey) &&
            !event.altKey &&
            shortcutKey(event.nativeEvent)?.toLowerCase() === "c"
          ) {
            event.preventDefault();
            void copyName(branch.name);
          }
        }}
      >
        <button
          className="menu-row branch-menu-item"
          aria-current={branch.current || undefined}
          disabled={
            busy ||
            disabled ||
            branch.readOnly ||
            branch.current ||
            !!branch.worktree ||
            (!!root.operation && root.operation.kind !== "idle")
          }
          data-hint={
            branch.current
              ? "Current branch"
              : branch.worktree
                ? "Worktree · " + branch.worktree
                : branch.kind === "remote"
                  ? branch.refName
                  : "Switch to " + branch.name
          }
          onClick={() => {
            if (branch.kind === "remote") {
              setRemote({
                root,
                branch,
                known: known
                  ? {
                      branches: availableBranches,
                      revision: project.branchRevision,
                    }
                  : undefined,
              });
              setLocalName(branch.name.slice(branch.name.indexOf("/") + 1));
              setError("");
            } else void switchBranch(root, branch, known);
          }}
        >
          <BranchLabel branch={branch} hint={branch.name} />
          <small
            className="menu-text branch-upstream"
            data-hint={branch.upstream ?? undefined}
          >
            {branch.upstream?.replace("refs/remotes/", "")}
          </small>
        </button>
        <Tooltip inline label="Create branch from this branch">
          <button
            className="branch-row-action"
            aria-label={"Create branch from " + branch.name}
            disabled={
              busy ||
              disabled ||
              branch.readOnly ||
              (!!root.operation && root.operation.kind !== "idle")
            }
            onClick={() => {
              setCreate({ root, branch, known });
              setCreateName("");
              setError("");
            }}
          >
            <Plus size={14} />
          </button>
        </Tooltip>
        <Tooltip inline label="Favorite branch">
          <button
            className="branch-row-action"
            aria-label={"Favorite branch " + branch.name}
            aria-pressed={saved.favorites.includes(branch.refName)}
            onClick={() =>
              savePreferences(root, (previous) => ({
                ...previous,
                favorites: previous.favorites.includes(branch.refName)
                  ? previous.favorites.filter((ref) => ref !== branch.refName)
                  : [...previous.favorites, branch.refName],
              }))
            }
          >
            <Star
              size={14}
              fill={
                saved.favorites.includes(branch.refName)
                  ? "currentColor"
                  : "none"
              }
            />
          </button>
        </Tooltip>
        <Tooltip inline label="Copy branch name">
          <button
            className="branch-row-action"
            aria-label={"Copy branch name " + branch.name}
            onClick={() => void copyName(branch.name)}
          >
            <Copy size={14} />
          </button>
        </Tooltip>
      </div>
    );
    return (
      <>
        <div className="branch-source-section">
          <BranchSourceList
            branches={list}
            query={query}
            saved={savedBranches(saved, list)}
            prefer="recent"
            renderBranch={renderBranch}
          />
        </div>
      </>
    );
  }
  const visibleIds = [...trackedEntries, ...knownEntries]
    .filter((entry) => !entry.isRoot)
    .map((entry) => entry.repoId);
  function selectRepository(repoId: string, range = false) {
    if (busy || disabled) return;
    const anchor =
      selectionAnchor.current === null
        ? -1
        : visibleIds.indexOf(selectionAnchor.current);
    const end = visibleIds.indexOf(repoId);
    if (end < 0) return;
    if (range && anchor >= 0) {
      setSelected(
        new Set(
          visibleIds.slice(Math.min(anchor, end), Math.max(anchor, end) + 1),
        ),
      );
    } else {
      setSelected((previous) => {
        const next = new Set(previous);
        if (!next.delete(repoId)) next.add(repoId);
        return next;
      });
      selectionAnchor.current = repoId;
    }
  }
  function renderEntry(
    entry: Pick<RepositoryMetadata, "repoId" | "path" | "isRoot">,
  ) {
    const info = metadata.find((item) => item.repoId === entry.repoId);
    const temporary = !!stopped[entry.repoId];
    const known = trackingEnabled && (temporary || info?.tracked === false);
    const root = project.roots.find((item) => item.repoId === entry.repoId);
    const available = known ? info?.available : !!root;
    const items = branches[entry.repoId] ?? [];
    const action = known ? "Track" : "Stop tracking";
    const Icon = known ? EyeOff : Eye;
    const label = repositoryName(entry.path);
    const selectable = trackingEnabled && !entry.isRoot;
    const isSelected = selectable && selected.has(entry.repoId);
    return (
      <div
        key={entry.repoId}
        role={selectable ? "group" : undefined}
        aria-label={
          selectable ? (isSelected ? label + ", selected" : label) : undefined
        }
        aria-keyshortcuts={selectable ? "Control+Space Shift+Space" : undefined}
        data-selected={isSelected || undefined}
        onClickCapture={(event) => {
          if (
            selectable &&
            event.currentTarget.contains(event.target as Node) &&
            (event.ctrlKey || event.metaKey || event.shiftKey) &&
            !(event.target as Element).closest(".start-tracking,.stop-tracking")
          ) {
            event.preventDefault();
            event.stopPropagation();
            selectRepository(entry.repoId, event.shiftKey);
          }
        }}
        onKeyDownCapture={(event) => {
          if (
            selectable &&
            event.currentTarget.contains(event.target as Node) &&
            (event.ctrlKey || event.metaKey || event.shiftKey) &&
            (event.code === "Space" || event.key === "Enter")
          ) {
            event.preventDefault();
            event.stopPropagation();
            selectRepository(entry.repoId, event.shiftKey);
          }
        }}
        className={
          trackingEnabled
            ? "menu-row repository-tracking-row" +
              (temporary ? " stopped-repository" : "") +
              (!available ? " unavailable-repository" : "")
            : undefined
        }
      >
        {trackingEnabled &&
          (entry.isRoot ? (
            <span className="tracking-root-slot" data-hint="Root repository">
              Root
            </span>
          ) : (
            <Tooltip inline label={action}>
              <button
                className={known ? "start-tracking" : "stop-tracking"}
                disabled={busy || disabled || (known && !available)}
                aria-label={action + " " + entry.path}
                onClick={() => void trackRepository(entry, known)}
              >
                <Icon size={16} />
              </button>
            </Tooltip>
          ))}
        {!available ? (
          <span
            className="menu-text"
            data-hint={entry.path}
            tabIndex={selectable ? 0 : undefined}
          >
            {label} · Unavailable
          </span>
        ) : compact && root ? (
          branchContents(root, items, false)
        ) : (
          <SideSubmenu
            clickOnly
            className="branch-menu-root"
            label={entry.path}
            displayLabel={label}
          >
            <BranchFilter>
              {(query) =>
                known ? (
                  <KnownBranches
                    projectId={project.repoId}
                    repoId={entry.repoId}
                    revision={project.branchRevision}
                    refresh={knownRefresh}
                  >
                    {(snapshot, refs) =>
                      branchContents(snapshot, refs, true, query)
                    }
                  </KnownBranches>
                ) : (
                  root && branchContents(root, items, false, query)
                )
              }
            </BranchFilter>
          </SideSubmenu>
        )}
      </div>
    );
  }
  // The rail's continuous-corner mask clips fixed descendants in WebKit.
  const popup = open && (
    <dialog
      ref={dialog}
      className={
        compact
          ? "branch-menu side-submenu repository-branches-menu"
          : "branch-menu attached-dropdown"
      }
      tabIndex={compact ? -1 : undefined}
      aria-label="Repository branches"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (event.target === dialog.current) {
          const rect = dialog.current.getBoundingClientRect();
          if (
            event.clientX < rect.left ||
            event.clientX > rect.right ||
            event.clientY < rect.top ||
            event.clientY > rect.bottom
          )
            close();
        }
      }}
    >
      {!compact && <span aria-hidden="true" className="attached-join" />}
      {!compact && (
        <div className="branch-menu-search">
          <Search size={16} />
          <input
            autoFocus
            aria-label="Search repositories"
            placeholder="Filter repos…"
            value={repoSearch}
            onChange={(event) => setRepoSearch(event.target.value)}
          />
          <Tooltip inline label="Close branch menu">
            <button
              aria-label="Close branch menu"
              disabled={busy}
              onClick={() => close()}
            >
              <X size={16} />
            </button>
          </Tooltip>
        </div>
      )}
      {error && !create && (
        <ErrorNotice message={error} onDismiss={() => setError("")} />
      )}
      {loadError && <ErrorNotice message={loadError} />}
      {notice && (
        <OperationNotice message={notice} onDismiss={() => setNotice("")} />
      )}
      {trackingEnabled && metadata.some((item) => !item.isRoot) && (
        <div className="repository-selection-tools">
          <Tooltip
            inline
            label="Ctrl-click to toggle a repository. Shift-click to select a range."
          >
            <button
              disabled={busy || disabled || !visibleIds.length}
              onClick={() => {
                setSelected(new Set(visibleIds));
                selectionAnchor.current = visibleIds[0] ?? null;
              }}
            >
              {repoQuery ? "Select filtered" : "Select all"}
            </button>
          </Tooltip>
          <span role="status">{selected.size} selected</span>
          <button
            disabled={busy || disabled || !selected.size}
            aria-label="Clear selection"
            onClick={() => {
              setSelected(new Set());
              selectionAnchor.current = null;
            }}
          >
            Clear
          </button>
        </div>
      )}
      {loading && <p role="status">Loading branches…</p>}
      {create && (
        <dialog
          ref={createDialog}
          className="create-branch-tile"
          aria-label="Create branch"
          onCancel={(event) => {
            event.preventDefault();
            if (!busy) setCreate(null);
          }}
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void createBranch();
            }}
          >
            <label>
              Branch name
              <input
                autoFocus
                aria-label="Branch name"
                maxLength={1024}
                value={createName}
                disabled={busy}
                onChange={(event) => setCreateName(event.target.value)}
              />
            </label>
            {error && (
              <ErrorNotice message={error} onDismiss={() => setError("")} />
            )}
            <div>
              <button
                type="button"
                disabled={busy}
                onClick={() => setCreate(null)}
              >
                Cancel
              </button>
              <button
                className="primary"
                disabled={busy || disabled || !createName.trim()}
              >
                Create
              </button>
            </div>
          </form>
        </dialog>
      )}
      {remote && (
        <form
          className="remote-checkout"
          onSubmit={(event) => {
            event.preventDefault();
            if (!remoteBlocked)
              void switchBranch(
                remote.root,
                remote.branch,
                !!remote.known,
                localName,
              );
          }}
        >
          <p>
            Create a local branch tracking {remote.branch.name} in{" "}
            {remote.root.path} and switch to it.
          </p>
          <label>
            Local branch name
            <input
              autoFocus
              aria-label="Local branch name"
              maxLength={1024}
              value={localName}
              disabled={busy}
              onChange={(event) => setLocalName(event.target.value)}
            />
          </label>
          <div>
            <button
              type="button"
              disabled={busy}
              onClick={() => setRemote(null)}
            >
              Cancel
            </button>
            <button type="submit" disabled={!!remoteBlocked}>
              Create and switch
            </button>
          </div>
          {nameExists && (
            <p role="alert">
              A local branch with this name already exists. Choose another name.
            </p>
          )}
          {remoteStale && !loading && (
            <p role="alert">
              The repository changed. Select the remote branch again.
            </p>
          )}
        </form>
      )}
      <div className="branch-menu-roots">
        <SideSubmenuGroup controller={submenu}>
          {!trackedEntries.length &&
            !(trackingEnabled && knownEntries.length) &&
            repoQuery && <p role="status">No matching repositories</p>}
          {(compact || trackedEntries.length > 0) && (
            <div
              className={trackingEnabled ? "tracked-repositories" : undefined}
            >
              {trackingEnabled && <h3 className="tracked-heading">Tracked</h3>}
              {compact
                ? project.roots.map((root) => (
                    <div key={root.repoId}>
                      {branchContents(root, branches[root.repoId] ?? [], false)}
                    </div>
                  ))
                : trackedEntries.map(renderEntry)}
            </div>
          )}
          {trackingEnabled && knownEntries.length > 0 && (
            <section className="known-repositories" aria-label="Untracked">
              <h3>Untracked</h3>
              {knownEntries.map(renderEntry)}
            </section>
          )}
        </SideSubmenuGroup>
      </div>
    </dialog>
  );
  return (
    <>
      <button
        ref={trigger}
        className={
          compact ? "open-branch" : "branch branch-picker attached-trigger"
        }
        data-hint={compact ? "Branch" : undefined}
        disabled={disabled}
        aria-label={compact ? "Branch" : "Repos"}
        aria-description={
          compact ? undefined : "Repository branches and tracking"
        }
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          if (open) return close();
          setRepoSearch("");
          setError("");
          setOpen(true);
        }}
      >
        {compact ? (
          <GitBranch size={16} />
        ) : (
          <>
            <Folders size={17} aria-hidden="true" />
            <span>Repos</span>
            <ChevronDown size={13} aria-hidden="true" />
          </>
        )}
      </button>
      {compact && popup ? createPortal(popup, document.body) : popup}
    </>
  );
}

function BranchFilter({
  children,
}: {
  children: (query: string) => ReactNode;
}) {
  const [query, setQuery] = useState("");
  return (
    <>
      <div className="branch-menu-search">
        <Search size={16} />
        <input
          aria-label="Search branches"
          placeholder="Filter branches…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      {children(query)}
    </>
  );
}

// Mounted by the submenu only after explicit activation. Reading a known
// checkout must not add it to the tracked project or create a tab.
function KnownBranches({
  projectId,
  repoId,
  revision,
  refresh,
  children,
}: {
  projectId: string;
  repoId: string;
  revision?: number;
  refresh: number;
  children: (root: Snapshot, branches: Branch[]) => ReactNode;
}) {
  const [result, setResult] = useState<
    { root: Snapshot; branches: Branch[] } | string
  >();
  useEffect(() => {
    let live = true;
    // Keep the focused submenu and any open BranchTools dialog mounted
    // while refreshing. Rust rejects actions carrying an older revision.
    void history.knownBranches(projectId, repoId).then(
      (value) => {
        if (live) setResult(value);
      },
      (error) => {
        if (live) setResult(errorText(error));
      },
    );
    return () => {
      live = false;
    };
  }, [projectId, repoId, revision, refresh]);
  if (typeof result === "string")
    return (
      <>
        <ErrorNotice message={result} />
        <p>Branches unavailable.</p>
      </>
    );
  return result ? (
    children(result.root, result.branches)
  ) : (
    <p role="status">Loading branches…</p>
  );
}
