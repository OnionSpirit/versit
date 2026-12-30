import { CommitActions } from "../replay/CommitActions";
import type { Snapshot } from "../../ipc/repository";
import { useEffect, useState, type ReactNode } from "react";
import { GitBranch, GitCommitHorizontal, Tag } from "lucide-react";
import {
  history,
  type Branch,
  type Commit,
  type Details,
} from "../../ipc/history";
import { errorText } from "../../ipc/repository";
import { repositoryName } from "../../repositoryView";
import { ErrorNotice } from "../../shared/ErrorNotice";
import { ChangesTree } from "../changes/ChangesTree";
import { openCommitDiff } from "../changes/DiffWindow";
import { changeGroups, type ChangeFile } from "../changes/model";
import "./commit-changes.css";

export type Revision = {
  repoId: string;
  repository: string;
  commit: Commit;
  parent: string | null;
};
type Props = {
  revisions: Revision[];
  root?: Snapshot;
  refresh?: () => Promise<void>;
  projectId?: string;
  openHistory: (repoId: string, path: string) => void;
  onParent: (parent: string) => void;
  onGoToParent?: (parent: string) => void;
  pin?: ReactNode;
  comparedTo?: string;
  fileId?: string;
  path?: string;
  onSelect?: (fileId: string) => void;
};

function Membership({ repoId, commit }: Revision) {
  const [refs, setRefs] = useState<Branch[] | null>();
  useEffect(() => {
    let live = true;
    void history.containing(repoId, commit.oid).then(
      (value) => {
        if (live) setRefs(value);
      },
      () => {
        if (live) setRefs(null);
      },
    );
    return () => {
      live = false;
    };
  }, [repoId, commit.oid]);
  return (
    <div className="commit-membership" aria-label="Branches and tags">
      {refs === null
        ? "Branches and tags unavailable"
        : refs === undefined
          ? "Loading branches and tags…"
          : !refs.length
            ? "No branches or tags"
            : refs.map((ref) => {
                const Icon = ref.kind === "tag" ? Tag : GitBranch;
                return (
                  <span
                    key={ref.refName}
                    className="ref-badge"
                    data-kind={ref.kind}
                    data-hint={ref.refName}
                  >
                    <Icon size={13} />
                    <span>{ref.name}</span>
                  </span>
                );
              })}
    </div>
  );
}

// Both timelines pass the selection in display order. Keep failed entries in
// place so a partial response never promotes a different commit to the footer.
export function CommitChanges({
  revisions,
  root,
  refresh,
  projectId,
  openHistory,
  onParent,
  onGoToParent,
  pin,
  comparedTo,
  fileId,
  path,
  onSelect,
}: Props) {
  const first = revisions[0];
  const commit = first?.commit;
  const key = JSON.stringify(
    revisions.map((r) => [r.repoId, r.commit.oid, r.parent]),
  );
  const [loaded, setLoaded] = useState<{
    key: string;
    entries: (Details | null)[];
  }>();
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    setError("");
    async function read() {
      const entries: (Details | null)[] = [];
      for (let offset = 0; offset < revisions.length && live; offset += 4) {
        const batch = await Promise.all(
          revisions.slice(offset, offset + 4).map(async (r) => {
            try {
              return await history.details(r.repoId, r.commit.oid, r.parent);
            } catch (e) {
              if (live)
                setError((previous) =>
                  [
                    previous,
                    repositoryName(r.repository) +
                      " · " +
                      r.commit.oid.slice(0, 8) +
                      " · " +
                      errorText(e),
                  ]
                    .filter(Boolean)
                    .join(" "),
                );
              return null;
            }
          }),
        );
        entries.push(...batch);
      }
      if (live) setLoaded({ key, entries });
    }
    void read();
    return () => {
      live = false;
    };
  }, [key]);
  const entries = loaded?.key === key ? loaded.entries : undefined;
  const details = entries?.[0];
  const contexts = (entries ?? []).flatMap((entry, index) => {
    const revision = revisions[index];
    return entry
      ? [
          {
            ...revision,
            oid: revision.commit.oid,
            subject: revision.commit.subject,
            files: entry.files,
          },
        ]
      : [];
  });
  const selectedFile =
    onSelect &&
    (details?.files.find((file) => file.id === fileId) ??
      details?.files.find(
        (file) =>
          file.path === (commit?.matchedPath ?? path) || file.oldPath === path,
      ) ??
      details?.files[0]);
  function show(files: ChangeFile[]) {
    if (projectId)
      void openCommitDiff(projectId, files).catch((e) =>
        setError(errorText(e)),
      );
  }
  return (
    <div className="commit-files">
      {error && <ErrorNotice message={error} onDismiss={() => setError("")} />}
      <ChangesTree
        groups={changeGroups(contexts)}
        active={
          selectedFile
            ? JSON.stringify([
                first.repoId,
                commit.oid,
                first.parent,
                selectedFile.id,
              ])
            : undefined
        }
        onSelect={(item) => {
          if (item.repoId === first.repoId && item.oid === commit.oid)
            onSelect?.(item.id);
        }}
        onOpen={(file) => show([file])}
        onHistory={(file) => openHistory(file.repoId, file.path)}
        showDiff={
          projectId && contexts.length === revisions.length ? show : undefined
        }
        companion={
          root &&
          commit &&
          refresh && (
            <CommitActions
              key={key + root.generation}
              root={root}
              revisions={revisions}
              refresh={refresh}
            />
          )
        }
        footer={
          commit ? (
            <div
              key={JSON.stringify([first.repoId, commit.oid])}
              className="commit-info"
              tabIndex={0}
              aria-label="Commit details"
            >
              <div className="commit-heading">
                <button
                  data-hint="Copy hash"
                  aria-label={"Copy hash " + commit.oid}
                  onClick={() =>
                    void navigator.clipboard
                      .writeText(commit.oid)
                      .catch(() => setError("Could not copy hash."))
                  }
                >
                  <GitCommitHorizontal size={16} />
                  <code>{commit.oid.slice(0, 12)}</code>
                </button>
                {pin}
                {!pin && (
                  <small data-hint={first.repository}>
                    {repositoryName(first.repository)}
                  </small>
                )}
                {revisions.length > 1 && (
                  <small>{revisions.length} selected commits</small>
                )}
                <span data-hint={commit.email || undefined}>
                  {commit.author}
                </span>
                {comparedTo ? (
                  <small>Comparing with {comparedTo.slice(0, 10)}</small>
                ) : (
                  <div className="commit-parent">
                    {first.parent && onGoToParent ? (
                      <button
                        data-hint="Go to parent"
                        onClick={() => onGoToParent(first.parent!)}
                      >
                        ↑ Parent
                      </button>
                    ) : (
                      <span>Parent</span>
                    )}
                    {commit.parents.length ? (
                      <select
                        aria-label="Commit parent"
                        value={first.parent ?? ""}
                        onChange={(event) => onParent(event.target.value)}
                      >
                        {commit.parents.map((oid, index) => (
                          <option key={oid} value={oid}>
                            {index + 1} · {oid.slice(0, 10)}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <small>Empty tree</small>
                    )}
                  </div>
                )}
              </div>
              <Membership {...first} />
              <div className="commit-message">
                <strong>Commit message</strong>
                <pre aria-label="Commit message">
                  {details === undefined
                    ? "Loading commit…"
                    : details?.message.trimEnd() || commit.subject}
                </pre>
              </div>
            </div>
          ) : (
            <></>
          )
        }
      />
    </div>
  );
}
