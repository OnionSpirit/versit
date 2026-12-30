import { shortcutKey } from "../../shared/shortcut";
import { BranchList, useBranchActions } from "./BranchActions";
import { ErrorNotice } from "../../shared/ErrorNotice";
import { Tooltip } from "../../shared/Tooltip";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useAttachedDropdown } from "../../shared/useAttachedDropdown";
import {
  ArrowUpRight,
  ChevronDown,
  Folders,
  Search,
  X,
  EyeOff,
  Eye,
} from "lucide-react";
import { history, type Branch } from "../../ipc/history";
import {
  repositories,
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
import { inSubmenuRegion } from "../../shared/submenuGeometry";
import "./log.css";
import "./branch-menu.css";

export function BranchMenu({
  project,
  update,
  disabled = false,
  onTracking,
  onGoToRepository,
}: {
  project: Project;
  update: (project: Project) => void;
  disabled?: boolean;
  onGoToRepository?: (repoId: string) => void;
  onTracking?: (
    repoIds: string[],
    tracked: boolean,
    restoreDetached: string[],
  ) => Promise<void>;
}) {
  const [repoSearch, setRepoSearch] = useState("");
  const [untrackedExpanded, setUntrackedExpanded] = useState(false);
  const untrackedContents = useId();
  useEffect(() => {
    setUntrackedExpanded(!!repoSearch.trim());
  }, [repoSearch]);
  const [stopped, setStopped] = useState<
    Record<string, { repoId: string; path: string; isRoot: boolean }>
  >({});
  const [selected, setSelected] = useState(() => new Set<string>());
  const selectionAnchor = useRef<string | null>(null);
  const trackingEnabled = !!project.repositories && !!onTracking;
  async function trackRepository(
    entry: { repoId: string; path: string; isRoot: boolean },
    tracked: boolean,
  ) {
    if (!onTracking || flight.current || disabled || entry.isRoot) return;
    await actions.run(async () => {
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
    });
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
  const [loadError, setLoadError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const submenu = useRef<ActiveMenu | null>(null);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const fingerprint = JSON.stringify([
    refreshVersion,
    project.repoId,
    project.branchRevision,
    project.roots.map((root) => [root.repoId, root.head, root.branch]),
  ]);
  useLayoutEffect(() => {
    if (!open) return;
    if (dialog.current?.show) dialog.current.show();
    else dialog.current?.showModal();
  }, [open]);
  useAttachedDropdown(open, trigger, dialog, "left");
  const actions = useBranchActions({
    roots: project.roots,
    refs: branches,
    project,
    disabled,
    loading,
    refresh: async () => {
      setRefreshVersion((value) => value + 1);
      update(await repositories.refresh(project.repoId));
    },
    closeMenu: () => close(),
    focusMenu: () => trigger.current?.focus(),
  });
  const { busy, flight } = actions;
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
        popup.querySelector("dialog[open],.branch-operations") ||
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
    actions.reset();
    setStopped({});
    setSelected(new Set());
    selectionAnchor.current = null;
    dialog.current?.close?.();
    setOpen(false);
    if (restoreFocus) trigger.current?.focus();
  }
  function branchContents(root: Snapshot, refs: Branch[], search: string) {
    const query = search.trim().toLocaleLowerCase();
    const matches = refs.filter(
      (branch) =>
        branch.kind !== "tag" &&
        branch.name.toLocaleLowerCase().includes(query),
    );
    return (
      <div className="branch-source-section">
        <BranchList
          root={root}
          branches={matches}
          query={query}
          actions={actions}
        />
      </div>
    );
  }
  const visibleIds = [
    ...trackedEntries,
    ...(untrackedExpanded ? knownEntries : []),
  ]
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
    const hasTab = !known && available;
    const selectable = trackingEnabled && !entry.isRoot;
    const isSelected = selectable && selected.has(entry.repoId);
    return (
      <div
        key={entry.repoId}
        role={selectable ? "group" : undefined}
        aria-label={
          selectable ? (isSelected ? label + ", selected" : label) : undefined
        }
        aria-keyshortcuts={
          selectable
            ? "Control+Space Shift+Space Control+A Control+Shift+A"
            : undefined
        }
        data-selected={isSelected || undefined}
        data-openable={hasTab || undefined}
        onClickCapture={(event) => {
          if (
            selectable &&
            event.currentTarget.contains(event.target as Node) &&
            (event.ctrlKey || event.metaKey || event.shiftKey) &&
            !(event.target as Element).closest(
              ".start-tracking,.stop-tracking,.open-repository-tab",
            )
          ) {
            event.preventDefault();
            event.stopPropagation();
            selectRepository(entry.repoId, event.shiftKey);
          }
        }}
        onKeyDownCapture={(event) => {
          if (
            trackingEnabled &&
            !busy &&
            !disabled &&
            !event.defaultPrevented &&
            !event.altKey &&
            (event.ctrlKey || event.metaKey) &&
            (event.target as Element).closest(".repository-tracking-row") ===
              event.currentTarget &&
            !(event.target as Element).closest(
              "input,textarea,select,[contenteditable=true]",
            ) &&
            shortcutKey(event.nativeEvent)?.toLowerCase() === "a"
          ) {
            event.preventDefault();
            event.stopPropagation();
            setSelected(event.shiftKey ? new Set() : new Set(visibleIds));
            selectionAnchor.current = event.shiftKey
              ? null
              : (visibleIds[0] ?? null);
            return;
          }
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
            : hasTab
              ? "menu-row repository-shortcut-row"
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
        {known || !available ? (
          <span
            className="menu-text"
            data-hint={entry.path}
            tabIndex={selectable ? 0 : undefined}
          >
            {label}
            {!available && " · Unavailable"}
          </span>
        ) : (
          <SideSubmenu
            clickOnly
            className="branch-menu-root"
            label={entry.path}
            displayLabel={label}
            trailingAction={
              hasTab && (
                <button
                  type="button"
                  className="open-repository-tab"
                  aria-label={"Go to repository tab " + entry.path}
                  data-hint="Go to repository tab"
                  disabled={busy || disabled || !onGoToRepository}
                  onClick={() => {
                    if (flight.current || !onGoToRepository) return;
                    close(false);
                    onGoToRepository(entry.repoId);
                  }}
                >
                  <ArrowUpRight size={17} aria-hidden="true" />
                </button>
              )
            }
          >
            <BranchFilter>
              {(query) => root && branchContents(root, items, query)}
            </BranchFilter>
          </SideSubmenu>
        )}
      </div>
    );
  }
  const popup = open && (
    <dialog
      ref={dialog}
      className="branch-menu attached-dropdown"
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
      <span aria-hidden="true" className="attached-join" />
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
      {actions.feedback}
      {loadError && <ErrorNotice message={loadError} />}
      <div className="branch-menu-roots" aria-busy={loading}>
        <SideSubmenuGroup controller={submenu}>
          {!trackedEntries.length &&
            !(trackingEnabled && knownEntries.length) &&
            repoQuery && <p role="status">No matching repositories</p>}
          {trackedEntries.length > 0 && (
            <div
              className={trackingEnabled ? "tracked-repositories" : undefined}
            >
              {trackingEnabled && <h3 className="tracked-heading">Tracked</h3>}
              {trackedEntries.map(renderEntry)}
            </div>
          )}
          {trackingEnabled && knownEntries.length > 0 && (
            <section className="known-repositories" aria-label="Untracked">
              <div className="known-repositories-heading">
                <h3>Untracked</h3>
                <button
                  type="button"
                  className="list-chevron"
                  aria-label={
                    (untrackedExpanded ? "Collapse" : "Expand") + " Untracked"
                  }
                  aria-controls={untrackedContents}
                  aria-expanded={untrackedExpanded}
                  onClick={() => {
                    submenu.current?.close();
                    setUntrackedExpanded((value) => !value);
                  }}
                />
              </div>
              <div id={untrackedContents} hidden={!untrackedExpanded}>
                {untrackedExpanded && knownEntries.map(renderEntry)}
              </div>
            </section>
          )}
        </SideSubmenuGroup>
        {loading && <p role="status">Loading branches…</p>}
      </div>
    </dialog>
  );
  return (
    <>
      <button
        ref={trigger}
        className="branch branch-picker attached-trigger"
        disabled={disabled}
        aria-label="Repos"
        aria-description="Repository branches and tracking"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          if (open) return close();
          setRepoSearch("");
          setUntrackedExpanded(false);
          actions.reset();
          setOpen(true);
        }}
      >
        <Folders size={17} aria-hidden="true" />
        <span>Repos</span>
        <ChevronDown size={13} aria-hidden="true" />
      </button>
      {popup}
      {actions.integration}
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
