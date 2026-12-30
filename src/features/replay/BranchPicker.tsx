import { viewState } from "@ui/bindings";
import { Search, Check, GitBranch, Cloud, LockKeyhole } from "@ui/icons";
import type { Branch } from "../../ipc/history";
import type { Snapshot } from "../../ipc/repository";
import { BranchSourceList } from "../../shared/BranchSourceList";
import {
  savedBranches,
  savedFor,
  useBranchPreferences,
} from "../../shared/branchPreferences";
import { ScrollingLabel } from "../../shared/ScrollingLabel";

export function canSwitch(branch: Branch) {
  return (
    branch.kind === "local" &&
    !branch.readOnly &&
    (branch.current || !branch.worktree)
  );
}

export function BranchPicker({
  root,
  branches,
  value,
  onSelect,
  label,
  localOnly = false,
  disabled = false,
}: {
  root: Snapshot;
  branches: Branch[];
  value: string;
  onSelect: (branch: string) => void;
  label: string;
  localOnly?: boolean;
  disabled?: boolean;
}) {
  const [query, setQuery] = viewState("");
  const q = query.trim().toLowerCase();
  const preferences = useBranchPreferences();
  const list = branches.filter(
    (b) =>
      b.kind !== "tag" &&
      (!localOnly || b.kind === "local") &&
      b.name.toLowerCase().includes(q),
  );
  const selected = branches.find((b) => b.refName === value);
  return (
    <section className="integration-branches" aria-label={label}>
      <div className="integration-caption">
        <strong>{label}</strong>
        {selected && (
          <span className="ref-badge" title={selected.name}>
            {selected.name}
          </span>
        )}
      </div>
      <label className="integration-search">
        <Search size={15} />
        <input
          aria-label={"Search " + label.toLowerCase()}
          placeholder="Search branches…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      <BranchSourceList
        branches={list}
        localOnly={localOnly}
        prefer={selected?.kind === "remote" ? "remote" : "local"}
        query={query}
        saved={savedBranches(savedFor(preferences, root, [root]), list)}
        renderBranch={(b) => {
          const chosen = value === b.refName;
          const unavailable = localOnly ? !canSwitch(b) : !!b.readOnly;
          const Icon = unavailable
            ? LockKeyhole
            : chosen
              ? Check
              : b.kind === "remote"
                ? Cloud
                : GitBranch;
          return (
            <button
              type="button"
              className="menu-row integration-branch"
              data-ref={b.refName}
              aria-label={b.name}
              aria-pressed={chosen}
              aria-current={b.current || undefined}
              disabled={disabled || unavailable}
              aria-description={
                unavailable
                  ? b.worktree || "Read-only branch"
                  : b.current
                    ? "Current branch"
                    : b.refName
              }
              data-hint={
                unavailable ? b.worktree || "Read-only branch" : undefined
              }
              key={b.refName}
              onClick={() => onSelect(b.refName)}
            >
              <Icon size={15} aria-hidden="true" />
              <ScrollingLabel>{b.name}</ScrollingLabel>
              {b.current && <small>HEAD</small>}
            </button>
          );
        }}
      />
    </section>
  );
}
