import {
  Integration,
  integrationKinds,
  type IntegrationKind,
} from "../replay/Integration";
import { RepositoryLabel } from "../../shared/ScrollingLabel";
import { ActionRail } from "../../shared/ActionRail";
import { ErrorNotice } from "../../shared/ErrorNotice";
import { Tooltip } from "../../shared/Tooltip";
import { IslandResizers } from "../../shared/IslandResizers";
import { repositoryName } from "../../repositoryView";
import { useEffect, useRef, useState } from "react";
import {
  repositories,
  errorText,
  type Project,
  type Snapshot,
} from "../../ipc/repository";
import { BatchCommit } from "./BatchCommit";
import { Outgoing } from "./Outgoing";
import { TransferView, transferBlock } from "./TransferView";
import type { TargetProps } from "./TargetFields";
import type { CSSProperties, ReactNode } from "react";
import { operationLabels } from "./operations";
import { operationButtons } from "./buttons";
import {
  destination,
  targets,
  useBatch,
  dismissBatch,
  prepareBatch,
  executeBatch,
  type Config,
  type Kind,
  type Plan,
  type Options,
} from "./batch";
import "./global-sync.css";

type Props = {
  project: Project;
  update: (project: Project) => void;
  disabled: boolean;
  inactive?: boolean;
};
export function GlobalSync(props: Props) {
  const [mounted, setMounted] = useState(!props.inactive);
  useEffect(() => {
    if (!props.inactive) setMounted(true);
  }, [props.inactive]);
  return mounted ? (
    <Synchronization {...props} visible={!props.inactive} />
  ) : null;
}
function Synchronization({
  project,
  update,
  visible,
  disabled,
}: Props & { visible: boolean }) {
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    if (visible && !disabled)
      section.current
        ?.querySelector<HTMLButtonElement>(".batch-actions [aria-pressed=true]")
        ?.focus();
  }, [visible, disabled]);
  const report = useBatch(project.repoId);
  const [integration, setIntegration] = useState<IntegrationKind>();
  const [integrationBusy, setIntegrationBusy] = useState(false);
  const [mode, setMode] = useState<Kind>(report?.kind ?? "push");
  const [checked, setChecked] = useState<string[]>([]);
  const [preview, setPreview] = useState(project.roots[0]?.repoId);
  const [settings, setSettings] = useState<Partial<Record<Kind, Options>>>({});
  const [review, setReview] = useState<Plan>();
  const [approved, setApproved] = useState(false);
  const [inspecting, setInspecting] = useState(false);
  const [preparing, setReading] = useState(false);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [refreshError, setRefreshError] = useState("");
  const [retry, setRetry] = useState(0);
  const reading = preparing || needsRefresh || inspecting;
  useEffect(() => {
    if (!visible) {
      setNeedsRefresh(true);
      setRefreshError("");
      return;
    }
    if (!needsRefresh || report) return;
    let live = true;
    void repositories
      .refresh(project.repoId)
      .then((next) => {
        if (!live) return;
        update(next);
        setNeedsRefresh(false);
      })
      .catch((reason) => {
        if (live) setRefreshError(errorText(reason));
      });
    return () => {
      live = false;
    };
  }, [visible, needsRefresh, project.repoId, report, retry]);
  const [error, setError] = useState("");
  const serial = useRef(0);
  const roots = project.roots;
  const root = roots.find((r) => r.repoId === preview) ?? roots[0];
  const ids = roots
    .filter((r) =>
      report
        ? report.rows.some((row) => row.repoId === r.repoId)
        : checked.includes(r.repoId),
    )
    .map((r) => r.repoId);
  const stamp = JSON.stringify(
    roots.map((r) => [r.repoId, r.generation, r.head, r.branch]),
  );
  useEffect(() => {
    serial.current++;
    setReading(false);
    setInspecting(false);
    setApproved(false);
  }, [stamp, visible]);
  useEffect(() => {
    setReview(undefined);
    setChecked((old) => old.filter((id) => roots.some((r) => r.repoId === id)));
  }, [stamp]);
  const kind = report?.kind ?? mode;
  const options = settings[kind] ?? {};
  const config = options.byId?.[root?.repoId] ?? {};
  function patch(changes: Options) {
    setSettings((old) => ({ ...old, [kind]: { ...old[kind], ...changes } }));
  }
  function configure(changes: Config) {
    const previous = config.generation === root.generation ? config : {};
    patch({
      byId: {
        ...options.byId,
        [root.repoId]: { ...previous, ...changes, generation: root.generation },
      },
    });
  }
  async function prepare() {
    if (!ids.length || reading || report) return;
    const ticket = ++serial.current;
    setReading(true);
    setError("");
    try {
      const result = await prepareBatch(project, ids, kind, options);
      if (ticket === serial.current) {
        setReview(result);
        setApproved(true);
      }
    } catch (e) {
      if (ticket === serial.current) setError(errorText(e));
    } finally {
      if (ticket === serial.current) setReading(false);
    }
  }
  const locked = !!review || reading || !!report || integrationBusy;
  const valid = review?.items.filter((i) => i.action || i.commit).length ?? 0;
  const stale = config.generation && config.generation !== root?.generation;
  const transfer =
    !report &&
    !review &&
    root &&
    !stale &&
    (kind === "push" || kind === "pull");
  const repositoryList = (
    <div
      className="batch-repositories"
      style={{ "--repository-count": roots.length } as CSSProperties}
    >
      <h3>Repositories · {ids.length} selected</h3>
      <div className="batch-repository-list" data-scroll-list>
        {roots.map((r) => {
          const cfg = options.byId?.[r.repoId];
          const name =
            kind === "push" && cfg?.generation === r.generation && cfg.source
              ? cfg.source
              : r.branch;
          return (
            <div className="batch-row" key={r.repoId}>
              <input
                type="checkbox"
                aria-label={"Include " + repositoryName(r.path)}
                checked={ids.includes(r.repoId)}
                disabled={locked}
                onChange={(e) => {
                  const include = e.currentTarget.checked;
                  setChecked((old) =>
                    include
                      ? [...old, r.repoId]
                      : old.filter((id) => id !== r.repoId),
                  );
                }}
              />
              <button
                data-hint={r.path + " · " + name}
                aria-label={"Preview " + repositoryName(r.path) + " " + name}
                aria-pressed={root === r}
                disabled={locked}
                onClick={() => setPreview(r.repoId)}
              >
                <RepositoryLabel name={repositoryName(r.path)} branch={name} />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
  return (
    <section
      ref={section}
      className="global-sync"
      aria-label="Sync"
      hidden={!visible}
      inert={!visible || disabled}
    >
      <ActionRail className="sync-heading batch-actions" label="Operations">
        {operationButtons.map(([id, Icon]) => (
          <Tooltip key={id} label={operationLabels[id]}>
            <button
              aria-label={operationLabels[id]}
              className={"batch-" + id}
              data-operation-kind={id}
              disabled={locked}
              aria-pressed={!integration && kind === id}
              aria-busy={!!report?.running && report.kind === id}
              onClick={() => {
                setIntegration(undefined);
                setMode(id);
                setError("");
              }}
            >
              <Icon size={19} />
            </button>
          </Tooltip>
        ))}
        {integrationKinds.map(([id, Icon, label]) => (
          <Tooltip label={label} key={id}>
            <button
              aria-label={label}
              data-operation-kind={id}
              className={"batch-" + id}
              disabled={locked}
              aria-pressed={integration === id}
              onClick={() => {
                setIntegration(id);
                setError("");
              }}
            >
              <Icon size={19} />
            </button>
          </Tooltip>
        ))}
      </ActionRail>
      {integration && !report ? (
        <div className="sync-integration">
          {refreshError && (
            <ErrorNotice
              message={refreshError}
              onDismiss={() => setRetry((n) => n + 1)}
            />
          )}
          {root ? (
            <Integration
              kind={integration}
              root={root}
              onBusy={setIntegrationBusy}
              refresh={async () =>
                update(await repositories.refresh(project.repoId))
              }
              selector={
                <label className="integration-repo-selector">
                  Repository
                  <select
                    aria-label="Repository"
                    disabled={integrationBusy}
                    value={root.repoId}
                    onChange={(event) => setPreview(event.target.value)}
                  >
                    {roots.map((item) => (
                      <option key={item.repoId} value={item.repoId}>
                        {repositoryName(item.path)} · {item.branch} —{" "}
                        {item.path}
                      </option>
                    ))}
                  </select>
                </label>
              }
            />
          ) : (
            <p>No tracked repositories.</p>
          )}
        </div>
      ) : (
        <>
          <div
            className={transfer ? "batch-body transfer-layout" : "batch-body"}
          >
            {transfer ? (
              <BatchTransfer
                project={project}
                root={root}
                kind={kind}
                visible={visible}
                disabled={reading}
                force={!!options.force}
                config={config}
                configure={configure}
                repositoryList={repositoryList}
                previewOnly={!ids.includes(root.repoId)}
                inspecting={inspecting}
                setInspecting={setInspecting}
              />
            ) : (
              <>
                <IslandResizers />
                <aside>{repositoryList}</aside>
                <section className="batch-main" aria-live="polite">
                  {report ? (
                    <>
                      <h3>
                        {report.running ? "Running" : "Finished"} ·{" "}
                        {
                          report.rows.filter((r) => r.status === "success")
                            .length
                        }{" "}
                        of {report.rows.length} succeeded
                      </h3>
                      {report.rows.map((r) => (
                        <div
                          className="batch-result"
                          key={r.repoId}
                          data-status={r.status}
                        >
                          <strong>
                            {r.status === "partial"
                              ? "Partial success"
                              : r.status}
                          </strong>
                          <div>
                            {repositoryName(r.path)}
                            <small>{r.detail}</small>
                          </div>
                        </div>
                      ))}
                      {report.warning && <p role="alert">{report.warning}</p>}
                    </>
                  ) : review ? (
                    <Review projectId={project.repoId} plan={review} />
                  ) : root ? (
                    <>
                      <h3
                        className="batch-preview-title"
                        data-hint={root.path + " · " + root.branch}
                      >
                        {repositoryName(root.path)} · {root.branch}
                      </h3>
                      {!ids.includes(root.repoId) && (
                        <p className="batch-note">
                          Preview only. This repository is not selected.
                        </p>
                      )}
                      {stale ? (
                        <p role="alert">
                          Repository changed. Review your selection or{" "}
                          <button
                            onClick={() =>
                              patch({
                                byId: { ...options.byId, [root.repoId]: {} },
                              })
                            }
                          >
                            Reset settings
                          </button>
                        </p>
                      ) : kind === "commit" ? (
                        <>
                          <div className="batch-messages">
                            <label>
                              Shared commit message
                              <textarea
                                disabled={reading}
                                value={options.message ?? ""}
                                onChange={(e) =>
                                  patch({ message: e.target.value })
                                }
                              />
                            </label>
                            <label>
                              Override for this repository
                              <textarea
                                disabled={reading}
                                placeholder="Use shared message"
                                value={config.message ?? ""}
                                onChange={(e) =>
                                  configure({
                                    message: e.target.value || undefined,
                                  })
                                }
                              />
                            </label>
                          </div>
                          <BatchCommit
                            project={project}
                            root={root}
                            selection={config.selection ?? {}}
                            onSelection={(selection) =>
                              configure({ selection })
                            }
                            disabled={reading}
                          />
                        </>
                      ) : (
                        <Destination
                          visible={visible}
                          key={JSON.stringify([
                            kind,
                            root.repoId,
                            root.generation,
                          ])}
                          root={root}
                          kind={kind}
                          config={config}
                        />
                      )}
                    </>
                  ) : (
                    <p>No tracked repositories.</p>
                  )}
                </section>
              </>
            )}
          </div>
          <div className="batch-controls">
            {refreshError && (
              <>
                <ErrorNotice message={refreshError} />
                <button
                  onClick={() => {
                    setRefreshError("");
                    setRetry((n) => n + 1);
                  }}
                >
                  Retry refresh
                </button>
              </>
            )}
            {error && (
              <ErrorNotice message={error} onDismiss={() => setError("")} />
            )}
            {report ? (
              <button
                disabled={report.running}
                onClick={() => {
                  dismissBatch(project.repoId);
                  const byId = { ...options.byId };
                  for (const row of report.rows) {
                    if (row.status === "success" || row.status === "partial")
                      delete byId[row.repoId];
                  }
                  patch({
                    byId,
                    force: false,
                    andPush: false,
                    message: Object.keys(byId).length
                      ? options.message
                      : undefined,
                  });
                  setChecked([]);
                  setMode(kind);
                }}
              >
                Done
              </button>
            ) : review ? (
              <>
                <button
                  disabled={preparing}
                  onClick={() => setReview(undefined)}
                >
                  Back
                </button>
                {!approved ? (
                  <button
                    className="batch-run primary"
                    disabled={reading || !ids.length}
                    onClick={() => void prepare()}
                  >
                    {reading
                      ? "Preparing…"
                      : "Review " + operationLabels[kind] + " again"}
                  </button>
                ) : (
                  <button
                    className="batch-confirm primary"
                    disabled={!valid || reading || !visible}
                    onClick={() => {
                      void executeBatch(review, update);
                      setReview(undefined);
                      setChecked([]);
                    }}
                  >
                    Confirm{" "}
                    {review.force
                      ? "Force Push"
                      : review.andPush
                        ? "Commit and Push"
                        : operationLabels[kind]}{" "}
                    · {valid}
                  </button>
                )}
              </>
            ) : (
              <>
                {kind === "push" && (
                  <label>
                    <input
                      disabled={reading}
                      type="checkbox"
                      checked={!!options.force}
                      onChange={(e) => patch({ force: e.target.checked })}
                    />
                    Force Push
                  </label>
                )}
                {kind === "commit" && (
                  <label>
                    <input
                      disabled={reading}
                      type="checkbox"
                      checked={!!options.andPush}
                      onChange={(e) => patch({ andPush: e.target.checked })}
                    />
                    Commit and Push
                  </label>
                )}
                <button
                  className="batch-run primary"
                  disabled={!ids.length || reading}
                  onClick={() => void prepare()}
                >
                  {reading && !inspecting
                    ? "Preparing…"
                    : "Review " + operationLabels[kind] + " · " + ids.length}
                </button>
              </>
            )}
          </div>
        </>
      )}
    </section>
  );
}
type DestinationProps = {
  root: Snapshot;
  visible: boolean;
  config: Config;
};

function useTargets(root: Snapshot, visible: boolean) {
  const key = JSON.stringify([
    root.repoId,
    root.generation,
    root.head,
    root.branch,
  ]);
  const [state, setState] = useState<{
    key: string;
    data?: Awaited<ReturnType<typeof targets>>;
    error?: string;
  }>();
  useEffect(() => {
    if (!visible) return;
    let live = true;
    void targets(root).then(
      (data) => {
        if (live) setState({ key, data });
      },
      (e) => {
        if (live) setState({ key, error: errorText(e) });
      },
    );
    return () => {
      live = false;
    };
  }, [key, visible]);
  return state?.key === key ? state : undefined;
}

function Destination({
  root,
  visible,
  config,
  kind,
}: DestinationProps & { kind: Kind }) {
  const state = useTargets(root, visible);
  if (state?.error) return <ErrorNotice message={state.error} />;
  if (!state?.data) return <p>Loading destinations…</p>;
  const data = state.data;
  const { remote, branch } = destination(root, kind, data, config);
  if (kind === "fetch" || kind === "update")
    return (
      <>
        <p>
          {kind === "fetch"
            ? "Fetch updates remote references and leaves local files unchanged."
            : "Fetch and rebase onto the upstream. Local edits will be saved and restored."}
        </p>
        <p>
          {remote?.name ?? "No default remote"} · {remote?.url}
        </p>
        {kind === "update" && (
          <p>{data.target ? "Upstream · " + branch : "No upstream"}</p>
        )}
      </>
    );
}

function BatchTransfer({
  project,
  root,
  kind,
  config,
  force,
  visible,
  disabled,
  configure,
  repositoryList,
  previewOnly,
  inspecting,
  setInspecting,
}: DestinationProps & {
  project: Project;
  kind: "push" | "pull";
  force: boolean;
  disabled: boolean;
  configure: (c: Config) => void;
  repositoryList: ReactNode;
  previewOnly: boolean;
  inspecting: boolean;
  setInspecting: (value: boolean) => void;
}) {
  const state = useTargets(root, visible);
  const data = state?.data;
  const { remote, branch } = destination(
    root,
    kind,
    data ?? { remotes: [], target: undefined },
    config,
  );
  const target: TargetProps = {
    root,
    mode: kind,
    refs: data?.refs ?? [],
    remotes: data?.remotes ?? [],
    route: {
      source: config.source,
      remote: remote?.name ?? "",
      branch,
      strategy: config.strategy ?? "",
    },
    disabled: disabled || !data,
    onTarget: (route) =>
      configure({
        ...route,
        token: data?.remotes.find((r) => r.name === route.remote)?.token,
      }),
  };
  const scope = JSON.stringify([
    state?.key,
    kind,
    remote?.token,
    branch,
    config.source,
    force,
    visible,
  ]);
  const [checked, setChecked] = useState<{
    scope: string;
    item: Plan["items"][number];
  }>();
  const preview = checked?.scope === scope ? checked.item : undefined;
  const serial = useRef(0);
  useEffect(() => {
    setChecked(undefined);
    return () => {
      serial.current++;
      setInspecting(false);
    };
  }, [scope, setInspecting]);
  async function inspect() {
    const ticket = ++serial.current;
    setInspecting(true);
    setChecked(undefined);
    try {
      const plan = await prepareBatch(project, [root.repoId], "push", {
        force,
        byId: { [root.repoId]: config },
      });
      if (ticket === serial.current) setChecked({ scope, item: plan.items[0] });
    } finally {
      if (ticket === serial.current) setInspecting(false);
    }
  }
  return (
    <>
      {state?.error && <ErrorNotice message={state.error} />}
      {preview?.error && (
        <ErrorNotice
          message={preview.error}
          onDismiss={() => setChecked(undefined)}
        />
      )}
      <TransferView
        {...target}
        projectId={project.repoId}
        visible={visible}
        loading={!state}
        repositories={repositoryList}
        previewOnly={previewOnly}
        push={preview?.push}
        inspect={
          kind === "push" && (
            <button
              className="inspect-push"
              disabled={target.disabled || !!transferBlock(target)}
              onClick={() => void inspect()}
            >
              {inspecting ? "Checking…" : "Preview Push"}
            </button>
          )
        }
      />
    </>
  );
}
function Review({ plan, projectId }: { plan: Plan; projectId: string }) {
  return (
    <>
      <h3>Review selected repositories</h3>
      {plan.force && (
        <p role="alert">
          Force Push can replace remote history. Each remote branch must still
          match its reviewed revision.
        </p>
      )}
      {plan.items.map((i) => (
        <article key={i.root.repoId}>
          <strong>
            {repositoryName(i.root.path)}
            {!i.push && " · " + i.root.branch}
          </strong>
          <p>{i.description}</p>
          {i.error && <p role="alert">Will not run · {i.error}</p>}
          {i.push && (
            <>
              <code>
                {i.push.previous ?? "New branch"} → {i.push.head}
              </code>
              {i.push.upToDate ? (
                <p>Already up to date</p>
              ) : (
                <Outgoing
                  projectId={projectId}
                  root={i.root}
                  commits={i.push.commits}
                  truncated={i.push.truncated}
                />
              )}
            </>
          )}
          {i.commit && (
            <>
              <pre>{i.message}</pre>
              {!!i.commit.mixed?.length && (
                <p role="alert">
                  Working versions replace staged changes in{" "}
                  {i.commit.mixed.join(", ")}
                </p>
              )}
              <details>
                <summary>{i.commit.files.length} files · Show changes</summary>
                <pre>{i.commit.files.join("\n")}</pre>
                <pre>{i.commit.patch}</pre>
              </details>
            </>
          )}
        </article>
      ))}
    </>
  );
}
