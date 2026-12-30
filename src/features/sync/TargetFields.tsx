import { BranchOption } from "../../shared/BranchLabel";
import { uniqueId } from "@ui/bindings";
import { ArrowLeft, ArrowRight, GitBranch } from "@ui/icons";
import type { Branch } from "../../ipc/history";
import type { Snapshot } from "../../ipc/repository";
import { defaultTarget } from "./operations";
import type { Remote } from "../../ipc/sync";

export type PullStrategy = "" | "merge" | "ffOnly";
type RemoteProps = {
  remotes: Remote[];
  remote: string;
  onRemote: (remote: string) => void;
  disabled: boolean;
};

export function RemoteField({
  remotes,
  remote,
  onRemote,
  disabled,
}: RemoteProps) {
  return (
    <label className="transfer-remote">
      Remote
      <span className="transfer-select">
        <select
          className="sync-remote"
          aria-label="Remote"
          data-hint={remote || undefined}
          value={remote}
          disabled={disabled}
          onChange={(event) => onRemote(event.target.value)}
        >
          <option value="">Select remote</option>
          {remotes.map((item) => (
            <option key={item.name} value={item.name}>
              {item.name}
            </option>
          ))}
        </select>
        <span aria-hidden="true">{remote || "Select remote"}</span>
      </span>
    </label>
  );
}

export type Route = {
  source?: string;
  remote: string;
  branch: string;
  strategy: PullStrategy;
};
export type TargetProps = {
  root: Snapshot;
  mode: "push" | "pull";
  remotes: Remote[];
  refs: Branch[];
  route: Route;
  onTarget: (route: Route) => void;
  disabled: boolean;
};

export function TargetFields({
  root,
  mode,
  remotes,
  refs,
  route,
  onTarget,
  disabled,
}: TargetProps) {
  const { source, remote, branch } = route;
  const list = uniqueId();
  const prefix = "refs/remotes/" + remote + "/";
  const locals = refs.filter((ref) => ref.kind === "local" && !ref.readOnly);
  const local = source ?? root.branch;
  const current = (
    <label className="transfer-local">
      Local branch
      {mode === "push" ? (
        <span className="transfer-select">
          <select
            className="sync-source"
            aria-label="Local branch"
            data-hint={local}
            value={local}
            disabled={
              disabled || !root.head || root.branch.startsWith("detached ")
            }
            onChange={(event) => {
              const value = event.target.value;
              const target = defaultTarget(remotes, refs, value);
              onTarget({
                source: value === root.branch ? undefined : value,
                remote: target?.remote.name ?? "",
                branch: target?.branch ?? value,
                strategy: "",
              });
            }}
          >
            {!locals.some((ref) => ref.name === local) && (
              <option value={local} disabled={!!source}>
                {local}
              </option>
            )}
            {locals.map((ref) => (
              <BranchOption key={ref.refName} branch={ref} value={ref.name} />
            ))}
          </select>
          <span aria-hidden="true">{local}</span>
        </span>
      ) : (
        <span className="transfer-current" data-hint={local}>
          <GitBranch size={15} />
          <span className="ref-badge">{local}</span>
        </span>
      )}
    </label>
  );
  const Direction = mode === "push" ? ArrowRight : ArrowLeft;
  return (
    <div className="transfer-fields">
      {current}
      <Direction aria-hidden="true" size={17} />
      <label className="transfer-upstream">
        Upstream
        <input
          className="sync-branch"
          aria-label="Upstream"
          data-hint={branch || undefined}
          list={list}
          value={branch}
          placeholder="Branch name"
          spellCheck={false}
          autoComplete="off"
          disabled={disabled}
          onChange={(event) =>
            onTarget({ ...route, branch: event.target.value })
          }
        />
        <datalist id={list}>
          {refs
            .filter(
              (ref) =>
                ref.kind === "remote" &&
                !ref.readOnly &&
                ref.refName.startsWith(prefix),
            )
            .map((ref) => (
              <option
                key={ref.refName}
                value={ref.refName.slice(prefix.length)}
              />
            ))}
        </datalist>
      </label>
    </div>
  );
}

export function PullOptions({
  strategy,
  disabled,
  onStrategy,
}: {
  strategy: PullStrategy;
  disabled: boolean;
  onStrategy: (strategy: PullStrategy) => void;
}) {
  return (
    <div className="pull-options">
      <label>
        Pull strategy
        <select
          className="sync-strategy"
          value={strategy}
          disabled={disabled}
          onChange={(event) => onStrategy(event.target.value as PullStrategy)}
        >
          <option value="">Select strategy</option>
          <option value="ffOnly">Fast-forward only</option>
          <option value="merge">Merge</option>
        </select>
      </label>
      <span>
        {strategy === "ffOnly"
          ? "Stop if the branches have diverged."
          : strategy === "merge"
            ? "If histories diverge, complete the merge in Merge and conflicts."
            : "Choose how to integrate the fetched commits."}
      </span>
    </div>
  );
}
