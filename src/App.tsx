import { useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  GitFork,
  GitBranch,
  FolderOpen,
  FolderGit2,
  X,
  ShieldQuestion,
  ArrowRight,
  Plus,
  History,
  FileClock,
  ExternalLink,
  AppWindow,
} from "lucide-react";
import { Demo } from "./Demo";
import { WindowControls } from "./WindowControls";
import { gitInfo } from "./ipc/git";
import {
  repositories,
  errorText,
  type Choice,
  type Project,
} from "./ipc/repository";
import { TabPanel } from "./TabPanel";
import {
  takeState,
  restoreState,
  forgetState,
  type Tab,
  type Floating,
} from "./tabs";
import "./workspace.css";

function Trust({
  choice,
  decide,
}: {
  choice: Choice;
  decide: (trust: boolean) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby="trust-title"
      onCancel={() => decide(false)}
    >
      <ShieldQuestion size={26} />
      <h2 id="trust-title">Доверяете этому репозиторию?</h2>
      <code>{choice.path}</code>
      {choice.nested.length > 0 && (
        <details open>
          <summary>Вложенные репозитории ({choice.nested.length})</summary>
          <ul>
            {choice.nested.map((path) => (
              <li key={path}>{path}</li>
            ))}
          </ul>
        </details>
      )}
      {choice.warnings.map((w, i) => (
        <p role="alert" key={i}>
          {w}
        </p>
      ))}
      <p>
        Доверие распространяется на все перечисленные рабочие копии. Локальные
        настройки Git и фильтры могут запускать программы даже при просмотре
        изменений. При коммите Git также запускает hooks и настроенную подпись.
        Открывайте только знакомые проекты.
      </p>
      <div>
        <button autoFocus onClick={() => decide(false)}>
          Отмена
        </button>
        <button className="primary" onClick={() => decide(true)}>
          Доверять и открыть
        </button>
      </div>
    </dialog>
  );
}

const projectTab = (project: Project): Tab => ({
  kind: "project",
  id: "project-" + project.repoId,
  projectId: project.repoId,
  title: project.roots[0].path.split("/").pop() || project.roots[0].path,
});

export function App() {
  const [info, setInfo] = useState("Проверка Git…");
  const [demo, setDemo] = useState(false);
  const [recent, setRecent] = useState<Choice[]>([]);
  const [pending, setPending] = useState<Choice | null>(null);
  const [projects, setProjects] = useState<Record<string, Project>>({});
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [active, setActive] = useState("");
  const [out, setOut] = useState<string[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const tab = tabs.find((t) => t.id === active && !out.includes(t.id));
  const project = tab && projects[tab.projectId];
  const repo = project?.roots[0];
  const fail = (e: unknown) => setError(errorText(e));
  const [menu, setMenu] = useState(false);
  const actions = useRef({ open, returned });
  actions.current = { open, returned };
  useEffect(() => {
    void gitInfo().then(setInfo);
    void repositories
      .list()
      .then(({ recent, startup }) => {
        setRecent(recent);
        setPending(startup);
      })
      .catch(fail)
      .finally(() => setBusy(false));
    if (!isTauri()) return;
    const listeners = [
      listen<string>("branches-changed", ({ payload }) => {
        void repositories
          .snapshot(payload)
          .then((project) => {
            setProjects((prev) =>
              prev[payload] &&
              (prev[payload].branchRevision ?? 0) <=
                (project.branchRevision ?? 0)
                ? { ...prev, [payload]: project }
                : prev,
            );
          })
          .catch(fail);
      }),
      listen<Floating>("tab-returned", (event) =>
        actions.current.returned(event.payload),
      ),
      listen<Tab>("open-tab", (event) => actions.current.open(event.payload)),
    ];
    return () =>
      listeners.forEach(
        (listener) => void listener.then((dispose) => dispose()),
      );
  }, []);
  useEffect(() => {
    document
      .querySelector(".project-tab.active")
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [active]);
  function update(project: Project) {
    setProjects((prev) =>
      (prev[project.repoId]?.branchRevision ?? 0) >
      (project.branchRevision ?? 0)
        ? prev
        : { ...prev, [project.repoId]: project },
    );
  }
  function open(next: Tab) {
    const editing = !!document.querySelector(".file-editor[open]");
    const match = tabs.find(
      (other) =>
        other.projectId === next.projectId &&
        other.kind === next.kind &&
        other.oid === next.oid &&
        other.repoId == next.repoId &&
        other.path == next.path,
    );
    if (match && out.includes(match.id)) {
      void invoke("focus_tab", { id: match.id }).catch(fail);
      return;
    }
    if (!match) setTabs((prev) => [...prev, next]);
    if (!editing) setActive(match?.id ?? next.id);
    setError("");
  }
  function returned({ tab, state }: Floating) {
    if (!tabs.some((t) => t.id === tab.id)) return;
    restoreState({ tab, state });
    setOut((prev) => prev.filter((id) => id !== tab.id));
    if (!document.querySelector(".file-editor[open]")) setActive(tab.id);
    void repositories.snapshot(tab.projectId).then(update).catch(fail);
  }
  function fallback(removed: string[]) {
    return (
      tabs.find((t) => !out.includes(t.id) && !removed.includes(t.id))?.id ?? ""
    );
  }
  async function detach(target: Tab) {
    setBusy(true);
    setOut((prev) => [...prev, target.id]);
    if (target.id === active) setActive(fallback([target.id]));
    try {
      await invoke("detach_tab", {
        entry: { tab: target, state: takeState(target.id) },
      });
    } catch (e) {
      setOut((prev) => prev.filter((id) => id !== target.id));
      setActive(target.id);
      fail(e);
    } finally {
      setBusy(false);
    }
  }
  async function choose(id: string | null) {
    setMenu(false);
    setBusy(true);
    setError("");
    try {
      setPending(await repositories.choose(id));
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }
  async function decide(trust: boolean) {
    if (!pending) return;
    setPending(null);
    if (!trust) return;
    setBusy(true);
    setError("");
    try {
      const project = await repositories.open(pending.id);
      update(project);
      open(projectTab(project));
      setRecent((await repositories.list()).recent);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }
  async function close(target: Tab) {
    const group = target.kind === "project";
    const ids = tabs
      .filter((t) =>
        group ? t.projectId === target.projectId : t.id === target.id,
      )
      .map((t) => t.id);
    setBusy(true);
    try {
      if (group) {
        if (ids.some((id) => out.includes(id)))
          await invoke("dock_project", { projectId: target.projectId });
        await repositories.close(target.projectId);
        setProjects((prev) => {
          const next = { ...prev };
          delete next[target.projectId];
          return next;
        });
      }
      ids.forEach(forgetState);
      setTabs((prev) => prev.filter((t) => !ids.includes(t.id)));
      setOut((prev) => prev.filter((id) => !ids.includes(id)));
      setActive((prev) => (ids.includes(prev) ? fallback(ids) : prev));
      setError("");
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }
  if (demo) return <Demo exit={() => setDemo(false)} />;
  return (
    <>
      <header data-tauri-drag-region className="live-header">
        <div className="brand">
          <GitFork size={23} strokeWidth={2.6} />
          Versit
        </div>
        {isTauri() && (
          <button
            className="add-project"
            disabled={busy}
            onClick={() => choose(null)}
            title="Открыть проект"
            aria-label="Открыть проект"
          >
            <FolderOpen size={16} />
            <span>Открыть</span>
          </button>
        )}
        {tabs.length > 0 && recent.length > 0 && (
          <div className="recent-menu">
            <button
              disabled={busy}
              aria-expanded={menu}
              onClick={() => setMenu(!menu)}
            >
              Недавние
            </button>
            {menu && (
              <>
                <div className="dismiss-menu" onClick={() => setMenu(false)} />
                <div
                  className="recent-list"
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setMenu(false);
                  }}
                >
                  {recent.map((item) => (
                    <button key={item.id} onClick={() => choose(item.id)}>
                      {item.path}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
        {repo && (
          <div className="branch" title={repo.branch}>
            <GitBranch size={16} />
            <span>{repo.branch}</span>
          </div>
        )}
        <WindowControls />
      </header>
      {tabs.length > 0 && (
        <div className="tab-strip" aria-label="Вкладки проектов">
          {tabs.map((t) => {
            const detached = out.includes(t.id);
            const Icon = detached
              ? AppWindow
              : t.kind === "project"
                ? FolderGit2
                : t.kind === "file"
                  ? FileClock
                  : History;
            const label =
              t.kind === "project" ? "Закрыть проект" : "Закрыть вкладку";
            return (
              <div
                key={t.id}
                className={
                  "project-tab " +
                  (detached ? "away" : t.id === active ? "active" : "")
                }
              >
                <button
                  className="activate-tab"
                  title={
                    (detached ? "Перейти к окну · " : "") +
                    (projects[t.projectId]?.roots[0].path ?? "") +
                    (t.path ? " · " + t.path : "")
                  }
                  aria-pressed={t.id === tab?.id}
                  onClick={() => open(t)}
                >
                  <Icon size={15} />
                  <span>{t.title}</span>
                </button>
                {!detached && (
                  <>
                    <button
                      className="detach"
                      disabled={busy}
                      title="Вынести в отдельное окно"
                      aria-label={"Вынести " + t.title}
                      onClick={() => detach(t)}
                    >
                      <ExternalLink size={13} />
                    </button>
                    <button
                      className={
                        t.kind === "project" ? "close-repo" : "close-tab"
                      }
                      disabled={busy}
                      title={label}
                      aria-label={label + " " + t.title}
                      onClick={() => close(t)}
                    >
                      <X size={14} />
                    </button>
                  </>
                )}
              </div>
            );
          })}
          <button
            className="new-tab"
            title="Открыть проект"
            aria-label="Новый проект"
            disabled={busy}
            onClick={() => choose(null)}
          >
            <Plus size={16} />
          </button>
        </div>
      )}
      {project && tab ? (
        <div className="tab-body">
          <TabPanel
            key={tab.id}
            project={project}
            tab={tab}
            update={update}
            paused={busy || !!pending}
            open={open}
            warning={error}
            clearWarning={() => setError("")}
          />
        </div>
      ) : (
        <section className={"welcome " + (tabs.length ? "with-tabs" : "")}>
          <div>
            <FolderGit2 size={40} strokeWidth={1.6} />
            <h1>
              {tabs.length
                ? "Вкладки в отдельных окнах"
                : "Открыть репозиторий"}
            </h1>
            <p>
              {tabs.length
                ? "Выберите вкладку сверху, чтобы перейти к её окну."
                : "Выберите корневую папку локальной рабочей копии Git."}
            </p>
            {isTauri() ? (
              <button
                className="primary"
                disabled={busy}
                onClick={() => choose(null)}
              >
                <FolderOpen size={17} />
                {busy ? "Загрузка…" : "Выбрать папку"}
              </button>
            ) : (
              <p>Для локальных файлов запустите Versit через pnpm tauri dev.</p>
            )}
            {error && <p role="alert">{error}</p>}
            {recent.length > 0 && (
              <section className="recent">
                <h2>Недавние</h2>
                {recent.map((item) => (
                  <button
                    key={item.id}
                    disabled={busy}
                    onClick={() => choose(item.id)}
                  >
                    <FolderGit2 size={17} />
                    <span>{item.path}</span>
                    <ArrowRight size={16} />
                  </button>
                ))}
              </section>
            )}
            {!tabs.length && (
              <button
                className="show-demo"
                disabled={busy}
                onClick={() => setDemo(true)}
              >
                Посмотреть демо <ArrowRight size={14} />
              </button>
            )}
          </div>
        </section>
      )}
      <footer>
        <span>{info}</span>
        {repo && (
          <span className="root-path" title={repo.path}>
            {repo.path}
          </span>
        )}
        {tab && tab.kind !== "project" && error && (
          <span role="alert">{error}</span>
        )}
        <span>Локальный Git</span>
      </footer>
      {pending && <Trust choice={pending} decide={decide} />}
    </>
  );
}
