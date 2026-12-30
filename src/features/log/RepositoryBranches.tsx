import { RepositoryLabel, ScrollingLabel } from "../../shared/ScrollingLabel";
import { useId, type ReactNode } from "react";
import type { Branch } from "../../ipc/history";
import type { Snapshot } from "../../ipc/repository";
import { repositoryName } from "../../repositoryView";
import {
  BranchList,
  type BranchSelection,
  type BranchActions,
} from "./BranchActions";
import "./repository-branches.css";

export function RepositoryBranches({
  root,
  active,
  included,
  viewedBranch,
  choose,
  disclosure,
  actions,
  search,
  branches,
  controller,
  query,
  selection,
  children,
}: {
  root: Snapshot;
  active: boolean;
  included?: boolean;
  viewedBranch?: string;
  choose: () => void;
  actions?: ReactNode;
  search?: ReactNode;
  disclosure?: { expanded: boolean; toggle: () => void };
  branches: Branch[];
  controller: BranchActions;
  query: string;
  selection: BranchSelection;
  children?: ReactNode;
}) {
  const contentsId = useId();
  const name = repositoryName(root.path);
  return (
    <section
      className="branch-repository log-repository"
      data-included={included}
    >
      <div className="log-root-header">
        <button
          className="menu-row root-heading"
          aria-description={root.path}
          aria-pressed={active}
          onClick={choose}
        >
          <RepositoryLabel name={name} branch={root.branch} />
        </button>
        {actions}
        {disclosure && (
          <button
            type="button"
            className="list-chevron log-root-toggle"
            aria-label={
              (disclosure.expanded ? "Collapse" : "Expand") +
              " branches for " +
              name
            }
            aria-description={root.path}
            aria-controls={contentsId}
            aria-expanded={disclosure.expanded}
            onClick={disclosure.toggle}
          />
        )}
      </div>
      {included && viewedBranch && (
        <div className="log-viewed-branch">
          <strong>Displayed</strong>
          <ViewedBranchBadge branch={viewedBranch} />
        </div>
      )}
      <div id={contentsId} hidden={disclosure?.expanded === false}>
        {search}
        {disclosure?.expanded !== false && (
          <BranchList
            root={root}
            branches={branches}
            query={query}
            actions={controller}
            selection={selection}
          />
        )}
        {children}
      </div>
    </section>
  );
}

function ViewedBranchBadge({ branch }: { branch: string }) {
  return (
    <span
      className="ref-badge"
      aria-label={"Viewing branch " + branch}
      tabIndex={0}
    >
      <ScrollingLabel>{branch}</ScrollingLabel>
    </span>
  );
}
