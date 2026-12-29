import { useEffect, useState, type ReactNode } from "react";
import { Check, GitCommitHorizontal, Link2 } from "lucide-react";
import { sync, type PushPreview, type SyncRange } from "../../ipc/sync";
import { errorText } from "../../ipc/repository";
import { IslandResizers } from "../../shared/IslandResizers";
import { Outgoing } from "./Outgoing";
import {
  PullOptions,
  RemoteField,
  TargetFields,
  type TargetProps,
} from "./TargetFields";
import { localTip } from "./operations";
import "./transfer.css";

type Props = TargetProps & {
  projectId: string;
  visible: boolean;
  loading: boolean;
  push?: PushPreview | null;
  previousPreview?: boolean;
  repositories?: ReactNode;
  previewOnly?: boolean;
  inspect?: ReactNode;
};

export function transferBlock({
  root,
  mode,
  route,
  refs,
  remotes,
}: TargetProps) {
  if (!root.head) return "Create a commit first.";
  if (root.branch.startsWith("detached "))
    return "Switch to a local branch first.";
  if (!localTip(root, refs, route.source))
    return "Select an available local branch.";
  if (root.operation && root.operation.kind !== "idle")
    return "Finish the current Git operation first.";
  if (mode === "pull" && root.files.length)
    return "Commit or stash your changes before pulling.";
  if (!remotes.length) return "Configure a remote URL first.";
  if (!route.remote) return "Select a remote to continue.";
  if (!remotes.find((item) => item.name === route.remote)?.usable)
    return "Check the remote URL and refspecs in Git.";
  if (!route.branch) return "Enter an upstream branch name.";
}

// Only compare immutable, locally available tips here. A live Push preview is
// the only result that can supply a token for the subsequent write.
function useTrackingRange(
  { root, visible, mode, loading }: Props,
  local?: string | null,
  upstream?: string,
) {
  const key = JSON.stringify([
    root.repoId,
    root.generation,
    mode,
    local,
    upstream,
  ]);
  const [result, setResult] = useState<{
    key: string;
    range?: SyncRange;
    error?: string;
  }>();
  useEffect(() => {
    if (!visible || loading || !local || !upstream) return;
    let live = true;
    void sync.range(root, local, upstream, mode === "pull").then(
      (range) => {
        if (live) setResult({ key, range });
      },
      (failure) => {
        if (live) setResult({ key, error: errorText(failure) });
      },
    );
    return () => {
      live = false;
    };
  }, [key, visible, loading]);
  return result?.key === key ? result : undefined;
}

export function TransferView(props: Props) {
  const {
    root,
    projectId,
    mode,
    remotes,
    route,
    refs,
    push,
    loading,
    repositories,
    previewOnly,
    inspect,
    previousPreview,
  } = props;
  const remote = remotes.find((r) => r.name === route.remote);
  const local = localTip(root, refs, route.source);
  const incoming = mode === "pull";
  const address = incoming ? remote?.url : remote?.pushUrl;
  const upstream =
    remote?.usable && remote.url === address
      ? refs.find(
          (ref) =>
            ref.kind === "remote" &&
            !ref.readOnly &&
            ref.refName === "refs/remotes/" + remote.name + "/" + route.branch,
        )?.oid
      : undefined;
  const cached = useTrackingRange(props, local, upstream);
  const range = push ?? cached?.range;
  const block = !loading && transferBlock(props);
  const placeholder = range
    ? undefined
    : loading
      ? "Loading branches…"
      : cached?.error ||
        (!remote?.usable || !route.branch || !local
          ? "Choose a branch and its upstream to see commits."
          : !upstream
            ? incoming
              ? "Fetch to preview this upstream. Pull will fetch before integrating."
              : "Use Preview Push to check this destination."
            : "Comparing branches…");
  const target = (
    <section
      className={
        "transfer-target" +
        (repositories ? " batch-fields" : "") +
        (push ? " sync-push-preview" : "")
      }
      aria-label={incoming ? "Pull source" : "Push destination"}
    >
      <div className="transfer-meta">
        <RemoteField
          remotes={remotes}
          remote={route.remote}
          onRemote={(remote) => props.onTarget({ ...route, remote })}
          disabled={props.disabled}
        />
        {address && (
          <span className="transfer-url" data-hint={address}>
            <Link2 size={14} />
            <code>{address}</code>
          </span>
        )}
      </div>
      <TargetFields {...props} />
      <div className="transfer-summary">
        {(!push || push.upToDate) && (
          <span className="transfer-revision" data-hint={local ?? undefined}>
            <GitCommitHorizontal size={15} />
            {local?.slice(0, 10) ?? "No commits"}
          </span>
        )}
        {push ? (
          <>
            <span
              className={
                previousPreview ? "transfer-warning" : "transfer-verified"
              }
            >
              {!previousPreview && <Check size={14} />}
              {previousPreview
                ? "Previous preview. Review again."
                : push.upToDate
                  ? "Already up to date."
                  : "Remote checked"}
            </span>
            <code data-hint={"refs/heads/" + push.branch}>
              refs/heads/{push.branch}
            </code>
            {!push.upToDate && (
              <span className="transfer-range">
                <code data-hint={push.previous ?? undefined}>
                  {push.previous ?? "New branch"}
                </code>
                <span>→</span>
                <code data-hint={push.head}>{push.head}</code>
              </span>
            )}
          </>
        ) : cached?.range ? (
          <>
            <span data-hint={upstream}>
              Last fetched · {upstream?.slice(0, 8)}
            </span>
            <span>
              {cached.range.ahead} ahead · {cached.range.behind} behind
            </span>
          </>
        ) : null}
        {inspect}
      </div>
      {previewOnly && (
        <span className="batch-note">
          Preview only. This repository is not selected.
        </span>
      )}
      {block && <span className="transfer-warning">{block}</span>}
      {incoming && (
        <PullOptions
          strategy={route.strategy}
          disabled={props.disabled}
          onStrategy={(strategy) => props.onTarget({ ...route, strategy })}
        />
      )}
    </section>
  );
  return (
    <Outgoing
      projectId={projectId}
      root={root}
      direction={incoming ? "incoming" : "outgoing"}
      commits={range?.commits ?? []}
      truncated={range?.truncated ?? false}
      placeholder={placeholder}
      render={(graph, tree) => (
        <>
          <IslandResizers />
          {repositories ? (
            <>
              <aside className="transfer-left">
                {repositories}
                {graph}
              </aside>
              <section className="batch-main transfer-main">
                {target}
                {tree}
              </section>
            </>
          ) : (
            <>
              <div className="transfer-left">
                {target}
                {graph}
              </div>
              {tree}
            </>
          )}
        </>
      )}
    />
  );
}
