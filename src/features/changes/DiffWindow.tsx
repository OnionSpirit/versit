import {
  HeaderAction,
  HeaderActionLayout,
} from "../../shared/HeaderActionLayout";
import { ErrorNotice } from "../../shared/ErrorNotice";
import { repositoryName } from "../../repositoryView";
import { IslandResizers } from "../../shared/IslandResizers";
import { useDiffDisplay, readDiffDisplay } from "../diffPreferences";
import { FullDiffButton } from "../FullDiffButton";
import { AppBrand } from "../../shared/AppBrand";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { editor, type EditorSession } from "../../ipc/editor";
import { deferred, Pending, observe, viewRef, viewState } from "@ui/bindings";
import { invoke } from "@tauri-apps/api/core";
import { FilePenLine, ExternalLink, FileCode2, GitCompare } from "@ui/icons";
import { history } from "../../ipc/history";
import {
  errorText,
  repositories as workspace,
  type Patch,
  type Layer,
  type Snapshot,
  type Entry,
} from "../../ipc/repository";
import type { Tab } from "../../tabs";
import { WindowControls } from "../../WindowControls";
import { GraphCell } from "../log/GraphCell";
import { graph } from "../log/graph";
import { PatchViewer } from "../PatchViewer";
import { ChangesTree } from "./ChangesTree";
import { changeGroups, type ChangeFile, type CommitContext } from "./model";
import "./diff-window.css";

const Editor = deferred(() =>
  import("../editor/Editor").then((m) => ({ default: m.Editor })),
);
export type WorkingDiff = {
  repoId: string;
  generation: string;
  id: string;
  key: string;
  path: string;
  repository: string;
  fingerprint: string;
  layer: Layer;
  left: string;
  right: string;
  sourceLabel?: string;
};
export function openWorkingDiff(
  projectId: string,
  repo: Snapshot,
  file: Entry,
  layer: Layer,
  fingerprint: string,
) {
  const tab: Tab = {
    id: crypto.randomUUID(),
    projectId,
    kind: "diff",
    repoId: repo.repoId,
    title: file.path,
    path: file.path,
  };
  const working: WorkingDiff = {
    repoId: repo.repoId,
    generation: repo.generation,
    id: file.id,
    path: file.path,
    repository: repo.path,
    fingerprint,
    layer,
    key: JSON.stringify([
      repo.repoId,
      repo.generation,
      file.id,
      layer,
      fingerprint,
    ]),
    left:
      layer === "staged"
        ? repo.head
          ? "HEAD"
          : "Empty tree"
        : layer === "untracked"
          ? "New file"
          : "Index",
    right: layer === "staged" ? "Index" : "Working copy",
  };
  return invoke<void>("detach_tab", { entry: { tab, state: { working } } });
}
export async function openCommitDiff(
  projectId: string,
  files: ChangeFile[],
  active = files[0]?.key,
  display = readDiffDisplay(),
) {
  const file = files.find((item) => item.key === active) ?? files[0];
  if (!file) return;
  const tab: Tab = {
    id: crypto.randomUUID(),
    projectId,
    kind: "diff",
    repoId: file.repoId,
    title: file.path,
    path: file.path,
  };
  const commits = new Map(
    files.map((item) => [JSON.stringify([item.repoId, item.oid]), item.commit]),
  );
  const diffFiles = files.map((item) => ({ ...item, commit: undefined }));
  await invoke("detach_tab", {
    entry: {
      tab,
      state: {
        diffCommits: Object.fromEntries(commits),
        diffFiles,
        diffActive: file.key,
        diffDisplay: display,
      },
    },
  });
}
export function DiffWindow({
  projectId,
  files,
  working,
  detachedEditor,
  initial,
  display,
}: {
  projectId: string;
  files: ChangeFile[];
  working?: WorkingDiff;
  detachedEditor?: EditorSession;
  initial?: string;
  display?: { full: boolean; split: boolean };
}) {
  const headerRef = viewRef<HTMLElement>(null);
  const [toolbar, setToolbar] = viewState<HTMLDivElement | null>(null);
  const [version, setVersion] = viewState(false);
  const [content, setContent] = viewState("");
  const [active, setActive] = viewState(initial ?? "");
  const { full, split, setFull, setSplit } = useDiffDisplay(display);
  const [result, setResult] = viewState<{
    key: string;
    full: boolean;
    patch: Patch;
  } | null>(null);
  const [error, setError] = viewState("");
  const file = files.find((item) => item.key === active) ?? files[0];
  const current = working ?? file;
  const [editing, setEditing] = viewState<EditorSession | null>(
    detachedEditor ?? null,
  );
  const [opening, setOpening] = viewState(false);
  const [saved, setSaved] = viewState(false);
  async function editWorkingFile() {
    if (!current || opening || editing) return;
    const root = { repoId: current.repoId, path: current.repository };
    setOpening(true);
    setError("");
    try {
      const document = await editor.openDiff(
        current.repoId,
        current.id,
        working?.generation ?? "",
        working ? undefined : file.oid,
        working ? undefined : file.parent,
      );
      if (document) {
        setVersion(false);
        setEditing({ root, file: document });
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setOpening(false);
    }
  }
  async function closeEditor() {
    if (!editing) return;
    await editor.close(editing.root, editing.file);
    if (detachedEditor) await getCurrentWindow().close();
    else setEditing(null);
  }
  observe(() => {
    if (!working || working.layer === "staged") return;
    const subscription = listen("detached-editor-saved", () => setSaved(true));
    return () => {
      void subscription.then((dispose) => dispose());
    };
  }, [working]);
  observe(() => {
    if (!current) return;
    let live = true;
    const request = working
      ? workspace.diff(working, working.id, working.layer, full)
      : history.diff(file.repoId, file.oid, file.parent, file.id, full);
    void request
      .then((patch) => {
        if (live) setResult({ key: current.key, full, patch });
      })
      .catch((e) => {
        if (live)
          setResult({
            key: current.key,
            full,
            patch: { patch: "", message: errorText(e) },
          });
      });
    return () => {
      live = false;
    };
  }, [current?.key, full]);
  observe(() => {
    if (!version || !file) return;
    let live = true;
    setContent("Loading…");
    void history
      .version(file.repoId, file.oid, file.parent, file.id)
      .then((text) => {
        if (live) setContent(text);
      })
      .catch((e) => {
        if (live) setContent(errorText(e));
      });
    return () => {
      live = false;
    };
  }, [file?.key, version]);
  const contexts = new Map<string, CommitContext>();
  for (const item of files) {
    const key = JSON.stringify([item.repoId, item.oid, item.parent]);
    if (!contexts.has(key))
      contexts.set(key, {
        repoId: item.repoId,
        repository: item.repository,
        oid: item.oid,
        parent: item.parent,
        sourceLabel: item.sourceLabel,
        commit: item.commit,
        subject: item.commit?.subject ?? "",
        files: [],
      });
    contexts.get(key)!.files.push(item);
  }
  const groups = changeGroups([...contexts.values()]);
  const repositories = new Map<string, ChangeFile[]>();
  for (const item of contexts.values()) {
    const first = item.files[0] as ChangeFile;
    if (!first.commit) continue;
    if (!repositories.has(item.repoId)) repositories.set(item.repoId, []);
    repositories.get(item.repoId)!.push(first);
  }
  function select(item: ChangeFile) {
    if (opening) return;
    setActive(item.key);
    setVersion(false);
    setError("");
  }
  const patch =
    result && result.key === current?.key && result.full === full
      ? result.patch
      : { patch: "", message: "Loading changes…" };
  if (editing) {
    return (
      <Pending fallback={<p role="status">Opening editor…</p>}>
        <Editor
          root={editing.root}
          file={editing.file}
          close={closeEditor}
          saved={() => {
            if (working && working.layer !== "staged") setSaved(true);
          }}
          workspace={{
            detached: !!detachedEditor,
            draft: editing.draft,
            error,
            ready: detachedEditor
              ? () => {
                  void editor.accept().catch((e) => setError(errorText(e)));
                }
              : undefined,
            detach: async (base, draft) => {
              await editor.detach(editing.root, base, draft);
              setEditing(null);
            },
          }}
        />
      </Pending>
    );
  }
  return (
    <HeaderActionLayout headerRef={headerRef}>
      <section className="diff-window">
        <header
          ref={headerRef}
          data-tauri-drag-region="deep"
          className="live-header"
        >
          <AppBrand />
          <strong
            data-tauri-drag-region
            data-header-reserve="160"
            data-hint={current?.repository + " · " + current?.path}
          >
            {current?.path ?? "Diff"}
          </strong>
          <div ref={setToolbar} hidden={version} />
          <HeaderAction
            label="Edit file"
            hint="Edit working file"
            className="edit-working"
            aria-label="Edit working file"
            disabled={!current || opening}
            onClick={() => void editWorkingFile()}
          >
            <FilePenLine size={17} />
          </HeaderAction>
          {!working && (
            <HeaderAction
              label={version ? "Back to diff" : "Snapshot"}
              hint={
                version
                  ? "Back to diff"
                  : "View the file at this revision without change markers"
              }
              aria-label={version ? "View diff" : "File version"}
              className="show-version"
              aria-pressed={version}
              onClick={() => setVersion(!version)}
            >
              {version ? <GitCompare size={16} /> : <FileCode2 size={16} />}
            </HeaderAction>
          )}

          <WindowControls />
        </header>

        {error && (
          <ErrorNotice message={error} onDismiss={() => setError("")} />
        )}
        <div
          className={
            "window-workspace diff-window-content" +
            (files.length > 1 || repositories.size > 0 ? " with-tree" : "")
          }
        >
          <IslandResizers />
          {(files.length > 1 || repositories.size > 0) && (
            <aside>
              {files.length > 1 && (
                <ChangesTree
                  groups={groups}
                  active={file?.key}
                  onSelect={select}
                  onGroupSelect={select}
                />
              )}
              {repositories.size > 0 && (
                <section className="diff-graph" aria-label="Commit Graph">
                  {[...repositories].map(([id, items]) => {
                    const rows = graph(
                      items.map((item) => item.commit!),
                      true,
                    );
                    const lanes = rows.reduce(
                      (n, row) =>
                        Math.max(n, row.before.length, row.after.length),
                      1,
                    );
                    return (
                      <div key={id}>
                        <strong data-hint={repositoryName(items[0].repository)}>
                          {repositoryName(items[0].repository)}
                        </strong>
                        {items.map((item, i) => (
                          <button
                            key={item.key}
                            aria-pressed={
                              file?.repoId === id && file.oid === item.oid
                            }
                            data-hint={item.oid + " · " + item.commit!.subject}
                            onClick={() => select(item)}
                          >
                            <GraphCell row={rows[i]} lanes={lanes} />
                            <code>{item.oid.slice(0, 8)}</code>
                            <span>{item.commit!.subject}</span>
                          </button>
                        ))}
                      </div>
                    );
                  })}
                </section>
              )}
            </aside>
          )}
          {version ? (
            <section className="historical-file">
              <pre>{content}</pre>
            </section>
          ) : (
            current && (
              <PatchViewer
                toolbar={toolbar}
                path={[
                  repositoryName(current.repository),
                  current.sourceLabel,
                  current.path,
                ]
                  .filter(Boolean)
                  .join(" · ")}
                left={
                  working?.left ?? file.parent?.slice(0, 10) ?? "Empty tree"
                }
                right={working?.right ?? file.oid.slice(0, 10)}
                {...(saved
                  ? {
                      patch: "",
                      message:
                        "Working file saved. Reopen this diff from Changes to compare the new version.",
                    }
                  : patch)}
                fullContext={full}
                splitMode={split}
                onSplitChange={setSplit}
                extraControls={
                  <>
                    <FullDiffButton header full={full} onChange={setFull} />
                    {files.length > 1 && (
                      <HeaderAction
                        label="Detach"
                        hint="Detach File Diff"
                        aria-label="Detach File Diff"
                        onClick={() =>
                          void openCommitDiff(projectId, [file], file.key, {
                            full,
                            split,
                          }).catch((e) => setError(errorText(e)))
                        }
                      >
                        <ExternalLink size={16} />
                      </HeaderAction>
                    )}
                  </>
                }
              />
            )
          )}
        </div>
      </section>
    </HeaderActionLayout>
  );
}
