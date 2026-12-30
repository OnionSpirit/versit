import { openConflictWindow } from "./ipc/windows";
import { ConflictTabs } from "./features/conflicts/ConflictTabs";
import { ErrorNotice } from "./shared/ErrorNotice";
import { AppBrand } from "./shared/AppBrand";
import { useTiles } from "./shared/useTiles";
import { GlobalSync } from "./features/sync/GlobalSync";
import { stable, observe, viewRef, viewState } from "@ui/bindings";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { ShieldQuestion } from "@ui/icons";
import { Create } from "./features/create/Create";
import { Navigation } from "./features/navigation/Navigation";
import { ProjectMenu } from "./features/navigation/ProjectMenu";
import { TabsBar } from "./features/navigation/TabsBar";
import { readWorkspaceLayout, saveWorkspaceLayout } from "./workspaceLayout";
import { HeaderActionLayout } from "./shared/HeaderActionLayout";
import { HeaderActions } from "./shared/HeaderActions";
import { Demo } from "./Demo";
import { WindowControls } from "./WindowControls";
import {
  repositories,
  errorText,
  type Choice,
  type Project,
} from "./ipc/repository";
import { TabPanel } from "./TabPanel";
import {
  repositoryTab,
  repositoryViews,
  isRepositoryTab,
} from "./repositoryView";
import { BranchMenu } from "./features/log/BranchMenu";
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
  decide: (trust: boolean, remember?: boolean) => void;
}) {
  const ref = viewRef<HTMLDialogElement>(null);
  const [remember, setRemember] = viewState(false);
  observe(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby="trust-title"
      className="trust-dialog"
      onCancel={(event) => {
        event.preventDefault();
        decide(false);
      }}
    >
      <ShieldQuestion size={26} />
      <h2 id="trust-title">Do you trust this repository?</h2>
      <code>{choice.path}</code>
      {choice.nested.length > 0 && (
        <details open>
          <summary>Nested repositories ({choice.nested.length})</summary>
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
        Trust applies to every listed working copy. Local Git settings and
        filters may run programs even when viewing changes. Git can also run
        hooks and configured signing commands when committing. Open only
        projects you trust.
      </p>
      <label className="remember-trust">
        <input
          type="checkbox"
          checked={remember}
          disabled={choice.warnings.length > 0}
          onChange={(event) => setRemember(event.target.checked)}
        />
        Don't ask again
      </label>
      <small>
        {choice.warnings.length
          ? "Trust can be saved after all nested repositories are discovered."
          : "For this folder and its listed nested repositories."}
      </small>
      <div>
        <button autoFocus onClick={() => decide(false)}>
          Cancel
        </button>
        <button className="primary" onClick={() => decide(true, remember)}>
          Trust and open
        </button>
      </div>
    </dialog>
  );
}

function OpenLocation({
  choice,
  decide,
}: {
  choice: Choice;
  decide: (location: "current" | "new" | null) => void;
}) {
  const dialog = viewRef<HTMLDialogElement>(null);
  observe(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="open-location"
      aria-labelledby="open-location-title"
      onCancel={(event) => {
        event.preventDefault();
        decide(null);
      }}
    >
      <h2 id="open-location-title">Where do you want to open this project?</h2>
      <code>{choice.path}</code>
      <div className="open-location-options">
        <button className="primary" autoFocus onClick={() => decide("current")}>
          Current instance
        </button>
        <button onClick={() => decide("new")}>New instance</button>
        <button onClick={() => decide(null)}>Cancel</button>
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
  const [demo, setDemo] = viewState(
    () => import.meta.env.MODE === "demo" && !isTauri(),
  );
  const [recent, setRecent] = viewState<Choice[]>([]);
  const [creating, setCreating] = viewState<"init" | "clone" | null>(null);
  const [pending, setPending] = viewState<Choice | null>(null);
  const [destination, setDestination] = viewState<Choice | null>(null);
  const [repositoryTarget, setRepositoryTarget] = viewState<{
    id: string;
    request: number;
  }>();
  const [branchTarget, setBranchTarget] = viewState<{
    projectId: string;
    repoId: string;
    branch: string;
    id: string;
  }>();
  const navigation = useTiles<"navigation">();
  const navigationOpen = navigation.active === "navigation";
  const [retained, setRetained] = viewState<string[]>([]);
  const retain = stable((id: string, keep: boolean) => {
    setRetained((old) =>
      keep ? [...old, id] : old.filter((item) => item !== id),
    );
  }, []);
  const [projects, setProjects] = viewState<Record<string, Project>>({});
  // Auto-open once per conflicting revision, including operations restored at startup.
  // Staging a file must not steal focus or reopen a window the user just closed.
  const conflicts = viewRef(new Map<string, string>());
  observe(() => {
    if (!isTauri()) return;
    const active = new Map<string, string>();
    for (const project of Object.values(projects)) {
      for (const root of project.roots) {
        const state = root.operation;
        if (!state?.conflicts.length || state.kind === "unsupported") continue;
        const key = JSON.stringify([state.kind, state.head, state.other]);
        active.set(root.repoId, key);
        if (conflicts.current.get(root.repoId) !== key)
          void openConflictWindow(root.repoId).catch((e) =>
            setError(errorText(e)),
          );
      }
    }
    conflicts.current = active;
  }, [projects]);
  const [tabs, setTabs] = viewState<Tab[]>([]);
  const [areas, setAreas] = viewState<
    Record<string, "changes" | "stash" | "log" | "sync" | "patch">
  >({});
  const [active, setActive] = viewState("");
  const [out, setOut] = viewState<string[]>([]);
  const [busy, setBusy] = viewState(true);
  const [error, setError] = viewState("");
  const tab = tabs.find((t) => t.id === active && !out.includes(t.id));
  const project = tab && projects[tab.projectId];
  const projectTabs = tabs.filter((item) => item.kind === "project");
  const headerProject = project ?? projects[projectTabs[0]?.projectId];
  const changesTab =
    headerProject &&
    projectTabs.find((item) => item.projectId === headerProject.repoId);
  const area = areas[headerProject?.repoId ?? ""] ?? "changes";
  const repo = headerProject?.roots[0];
  const fail = (e: unknown) => setError(errorText(e));
  const lastActive = viewRef<Record<string, string>>({});
  const revisions = viewRef<Record<string, number>>({});
  const closingProjects = viewRef(new Set<string>());
  const stoppedDetached = viewRef(new Set<string>());
  const actions = viewRef({ open, returned, incoming, goToRepository });
  actions.current = { open, returned, incoming, goToRepository };
  observe(() => {
    void repositories
      .list()
      .then(async ({ recent, startup }) => {
        setRecent(recent);
        if (startup) await routeChoice(startup, false);
      })
      .catch(fail)
      .finally(() => setBusy(false));
    if (!isTauri()) return;
    const listeners = [
      listen<string>("branches-changed", ({ payload }) => {
        void repositories
          .snapshot(payload)
          .then((project) => actions.current.incoming(project))
          .catch(fail);
      }),
      listen<Floating>("tab-returned", (event) =>
        actions.current.returned(event.payload),
      ),
      listen<Tab>("open-tab", ({ payload }) => {
        if (isRepositoryTab(payload))
          actions.current.goToRepository(payload.projectId, payload.repoId);
        else actions.current.open(payload);
      }),
    ];
    return () =>
      listeners.forEach(
        (listener) => void listener.then((dispose) => dispose()),
      );
  }, []);
  observe(() => {
    if (tab) lastActive.current[tab.projectId] = tab.id;
    document
      .querySelector(".project-tab.active")
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [active]);
  observe(() => {
    for (const item of Object.values(projects)) {
      if (
        !closingProjects.current.has(item.repoId) &&
        tabs.some(
          (entry) =>
            entry.projectId === item.repoId && entry.kind === "project",
        )
      )
        saveWorkspaceLayout(item, tabs, out);
    }
  }, [projects, tabs, out]);
  function incoming(project: Project) {
    if (revisions.current[project.repoId] !== undefined) update(project);
  }
  function update(project: Project, opening = false) {
    if (closingProjects.current.has(project.repoId)) return;
    const revision = project.branchRevision ?? 0;
    if ((revisions.current[project.repoId] ?? 0) > revision) return;
    const wasOpen = revisions.current[project.repoId] !== undefined;
    if (!wasOpen && !opening) return;
    revisions.current[project.repoId] = revision;
    setProjects((prev) => ({ ...prev, [project.repoId]: project }));
    if (!wasOpen || !project.repositories) return;
    const views = repositoryViews(project, out);
    const tracked = new Set(
      project.roots
        .filter((root) => views.get(root.repoId)?.snapshot)
        .map((root) => root.repoId),
    );
    const removed = tabs
      .filter(
        (item) =>
          item.projectId === project.repoId &&
          item.repoId &&
          !tracked.has(item.repoId),
      )
      .map((item) => item.id);
    if (removed.length) {
      for (const item of tabs)
        if (
          isRepositoryTab(item) &&
          removed.includes(item.id) &&
          out.includes(item.id)
        )
          stoppedDetached.current.add(item.repoId);
      setOut((prev) => prev.filter((id) => !removed.includes(id)));
      setActive((prev) =>
        removed.includes(prev) ? projectTab(project).id : prev,
      );
    }
    setTabs((previous) => {
      const remaining = previous.filter(
        (item) =>
          item.projectId !== project.repoId ||
          !item.repoId ||
          tracked.has(item.repoId),
      );
      const additions = project.roots
        .filter((root) => tracked.has(root.repoId))
        .map((root) => repositoryTab(project, root))
        .filter((item) => !remaining.some((entry) => entry.id === item.id));
      return additions.length || remaining.length !== previous.length
        ? [...additions, ...remaining]
        : previous;
    });
  }
  async function changeTracking(
    project: Project,
    ids: string[],
    tracked: boolean,
    restoreDetached: string[] = [],
  ) {
    const revision =
      revisions.current[project.repoId] ?? project.branchRevision;
    if (revision === undefined)
      throw Error("Refresh the project before changing tracking.");
    setBusy(true);
    try {
      const next = await repositories.setTracking(
        project.repoId,
        ids,
        tracked,
        revision,
      );
      update(next);
      if (tracked)
        for (const repoId of ids) {
          const snapshot = next.roots.find((root) => root.repoId === repoId);
          if (
            !snapshot ||
            (revisions.current[next.repoId] ?? 0) > (next.branchRevision ?? 0)
          )
            return;
          const restored = repositoryTab(next, snapshot);
          const wasDetached = stoppedDetached.current.delete(repoId);
          if (wasDetached && restoreDetached.includes(repoId)) {
            try {
              await invoke("detach_tab", {
                entry: { tab: restored, state: takeState(restored.id) },
              });
              setOut((previous) => [...previous, restored.id]);
            } catch (e) {
              setActive(restored.id);
              fail(e);
            }
          }
        }
    } finally {
      setBusy(false);
    }
  }
  function goToRepository(projectId: string, repoId: string) {
    const existing = tabs.find(
      (item) =>
        isRepositoryTab(item) &&
        item.projectId === projectId &&
        item.repoId === repoId,
    );
    if (!existing) return;
    if (out.includes(existing.id))
      void invoke("focus_tab", { id: existing.id }).catch(fail);
    else setActive(existing.id);
  }
  function open(next: Tab, branches = false) {
    const editing = !!document.querySelector("dialog[open]");
    const match = tabs.find(
      (other) =>
        other.projectId === next.projectId &&
        other.kind === next.kind &&
        other.oid === next.oid &&
        other.repoId == next.repoId &&
        other.path == next.path,
    );
    if (match && out.includes(match.id)) {
      void invoke("focus_tab", { id: match.id, branches }).catch(fail);
      return;
    }
    if (!match) setTabs((prev) => [next, ...prev]);
    if (!editing) {
      const id = match?.id ?? next.id;
      if (branches && isRepositoryTab(next)) {
        setRepositoryTarget((previous) => ({
          id,
          request: (previous?.request ?? 0) + 1,
        }));
      }
      setActive(id);
    }
    setError("");
  }
  function returned({ tab, state }: Floating) {
    if (
      closingProjects.current.has(tab.projectId) ||
      !tabs.some((t) => t.id === tab.id)
    )
      return;
    restoreState({ tab, state });
    setTabs((previous) => {
      const returning = previous.find((item) => item.id === tab.id);
      return returning
        ? [returning, ...previous.filter((item) => item.id !== tab.id)]
        : previous;
    });
    setOut((prev) => prev.filter((id) => id !== tab.id));
    if (!document.querySelector("dialog[open]")) setActive(tab.id);
    void repositories
      .snapshot(tab.projectId)
      .then((next) => {
        if (
          tab.repoId &&
          tab.id === "repo-" + tab.repoId &&
          next.repositories?.some(
            (item) => item.repoId === tab.repoId && !item.tracked,
          )
        )
          stoppedDetached.current.add(tab.repoId);
        incoming(next);
      })
      .catch(fail);
  }
  function fallback(removed: string[]) {
    const candidates = tabs.filter(
      (item) => !out.includes(item.id) && !removed.includes(item.id),
    );
    const project = candidates.find((item) => item.kind === "project");
    const previous =
      project &&
      candidates.find(
        (item) => item.id === lastActive.current[project.projectId],
      );
    return previous?.id ?? project?.id ?? candidates[0]?.id ?? "";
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
  async function refreshRecent() {
    try {
      setRecent((await repositories.list()).recent);
    } catch (e) {
      fail(e);
    }
  }
  async function revokeTrust(id: string) {
    setBusy(true);
    setError("");
    try {
      await repositories.revokeTrust(id);
      await refreshRecent();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }
  async function choose(id: string | null) {
    setBusy(true);
    setError("");
    try {
      const item = recent.find((entry) => entry.id === id);
      const existing = item?.openProjectId
        ? projects[item.openProjectId]
        : undefined;
      if (existing) {
        const last = tabs.find(
          (entry) => entry.id === lastActive.current[existing.repoId],
        );
        const selected = last ?? projectTab(existing);
        if (out.includes(selected.id))
          await invoke("focus_tab", { id: selected.id });
        else setActive(selected.id);
        navigation.close("navigation");
        return;
      }
      const choice = await repositories.choose(id);
      if (choice) await routeChoice(choice, projectTabs.length > 0);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }
  async function routeChoice(choice: Choice, askLocation: boolean) {
    if (askLocation) setDestination(choice);
    else if (choice.trusted) await openCandidate(choice, false, false);
    else setPending(choice);
  }
  async function chooseLocation(location: "current" | "new" | null) {
    const choice = destination;
    setDestination(null);
    if (!choice || !location) return;
    if (location === "current") {
      await routeChoice(choice, false);
      return;
    }
    setBusy(true);
    setError("");
    try {
      await repositories.openNew(choice.id);
      navigation.close("navigation");
      await refreshRecent();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }
  async function decide(trust: boolean, remember = false) {
    const choice = pending;
    setPending(null);
    if (choice && trust) await openCandidate(choice, remember, true);
  }
  async function openCandidate(
    choice: Choice,
    remember: boolean,
    confirmed: boolean,
  ) {
    setBusy(true);
    setError("");
    try {
      const project = await repositories.open(choice.id, remember, confirmed);
      const wasOpen = revisions.current[project.repoId] !== undefined;
      const layout = wasOpen ? undefined : readWorkspaceLayout(project);
      update(project, true);
      const changes = projectTab(project);
      setAreas((previous) => ({ ...previous, [project.repoId]: "changes" }));
      if (layout) {
        setTabs((previous) => [...layout.tabs, ...previous, changes]);
        for (const id of layout.detached) {
          const entry = layout.tabs.find((item) => item.id === id);
          if (!entry) continue;
          try {
            await invoke("detach_tab", { entry: { tab: entry, state: {} } });
            setOut((previous) => [...previous, id]);
          } catch (e) {
            fail(e);
          }
        }
      }
      if (out.includes(changes.id)) {
        await invoke("focus_tab", { id: changes.id });
      } else {
        setActive(changes.id);
      }
      navigation.close("navigation");
      await refreshRecent();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }
  async function close(target: Tab) {
    const owner = projects[target.projectId];
    if (isRepositoryTab(target) && owner?.repositories) {
      try {
        await changeTracking(owner, [target.repoId], false);
      } catch (e) {
        fail(e);
      }
      return;
    }
    const group = target.kind === "project";
    const ids = tabs
      .filter((t) =>
        group ? t.projectId === target.projectId : t.id === target.id,
      )
      .map((t) => t.id);
    setBusy(true);
    try {
      if (group) {
        closingProjects.current.add(target.projectId);
        await invoke("dock_project", { projectId: target.projectId });
        await repositories.close(target.projectId);
        delete lastActive.current[target.projectId];
        delete revisions.current[target.projectId];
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
      closingProjects.current.delete(target.projectId);
      setBusy(false);
    }
  }
  if (demo) return <Demo exit={() => setDemo(false)} />;
  return (
    <>
      <header data-tauri-drag-region className="live-header">
        <AppBrand />
        <HeaderActionLayout>
          {headerProject && changesTab && (
            <>
              <ProjectMenu
                title={changesTab.title}
                currentId={headerProject.repoId}
                currentPath={repo?.path}
                recent={recent}
                busy={busy}
                choose={(id) => void choose(id)}
                navigate={() => navigation.open("navigation")}
                closeProject={() => void close(changesTab)}
                onOpen={() => void refreshRecent()}
              />
              <BranchMenu
                key={headerProject.repoId}
                project={headerProject}
                update={update}
                disabled={busy}
                onGoToRepository={(repoId) =>
                  goToRepository(headerProject.repoId, repoId)
                }
                onTracking={(repoIds, tracked, restoreDetached) =>
                  changeTracking(
                    headerProject,
                    repoIds,
                    tracked,
                    restoreDetached,
                  )
                }
              />
              <HeaderActions
                selected={tab?.kind === "project" ? area : undefined}
                onSelect={(id) => {
                  if (id !== "log") setBranchTarget(undefined);
                  setAreas((previous) => ({
                    ...previous,
                    [headerProject.repoId]: id,
                  }));
                  open(changesTab);
                }}
              />
            </>
          )}
          <WindowControls />
        </HeaderActionLayout>
      </header>
      {error && project && tab && !navigationOpen && (
        <ErrorNotice message={error} onDismiss={() => setError("")} />
      )}
      {tabs.length > 0 && (
        <TabsBar
          leading={<ConflictTabs projects={projects} />}
          tabs={tabs.filter((item) => item.kind !== "project")}
          active={active}
          detached={out}
          busy={busy}
          branchFor={(item) =>
            projects[item.projectId]?.roots.find(
              (root) => root.repoId === item.repoId,
            )?.branch ?? undefined
          }
          pathFor={(item) =>
            (projects[item.projectId]?.roots.find(
              (root) => root.repoId === item.repoId,
            )?.path ?? "") + (item.path ? " · " + item.path : "")
          }
          canClose={(item) =>
            !(isRepositoryTab(item) && item.projectId === item.repoId)
          }
          onOpen={open}
          onClose={(item) => void close(item)}
          onDetach={(item) => void detach(item)}
          onReorder={(ids) =>
            setTabs((previous) => {
              const order = ids
                .map((id) => previous.find((item) => item.id === id))
                .filter((item): item is Tab => !!item);
              let index = 0;
              return previous.map((item) =>
                ids.includes(item.id) ? order[index++] : item,
              );
            })
          }
        />
      )}
      {project && tab ? (
        <div className="window-workspace tab-body">
          {projectTabs.map(
            (item) =>
              projects[item.projectId] && (
                <GlobalSync
                  key={item.projectId}
                  project={projects[item.projectId]}
                  update={update}
                  disabled={
                    busy ||
                    !!pending ||
                    !!creating ||
                    !!destination ||
                    navigationOpen
                  }
                  inactive={item.id !== tab.id || area !== "sync"}
                />
              ),
          )}
          {[
            tab,
            ...tabs.filter(
              (item) =>
                item.id !== tab.id &&
                retained.includes(item.id) &&
                !out.includes(item.id) &&
                projects[item.projectId]?.roots.some(
                  (root) => root.repoId === item.repoId,
                ),
            ),
          ].map((item) => (
            <TabPanel
              key={item.id}
              retain={retain}
              inactive={item.id !== tab.id}
              branchesRequest={
                repositoryTarget?.id === item.id
                  ? repositoryTarget.request
                  : undefined
              }
              area={area}
              branchTarget={
                branchTarget?.projectId === project.repoId
                  ? branchTarget
                  : undefined
              }
              project={projects[item.projectId]}
              tab={item}
              update={update}
              paused={
                busy ||
                !!pending ||
                !!creating ||
                !!destination ||
                navigationOpen
              }
              open={(item) => open(item, isRepositoryTab(item))}
            />
          ))}
        </div>
      ) : (
        <Navigation
          mode="screen"
          recent={recent}
          busy={busy}
          error={error}
          dismissError={() => setError("")}
          localAvailable={isTauri()}
          choose={(id) => void choose(id)}
          onRevokeTrust={(id) => void revokeTrust(id)}
          create={setCreating}
          demo={tabs.length ? undefined : () => setDemo(true)}
          currentProject={headerProject ? changesTab?.title : undefined}
        />
      )}
      {navigationOpen && (
        <Navigation
          mode="tile"
          project={headerProject}
          onBranch={(repoId, branch) => {
            if (
              !changesTab ||
              !headerProject?.roots.some((root) => root.repoId === repoId)
            )
              return;
            navigation.close("navigation");
            setBranchTarget({
              repoId,
              branch,
              id: crypto.randomUUID(),
              projectId: changesTab.projectId,
            });
            setAreas((previous) => ({
              ...previous,
              [changesTab.projectId]: "log",
            }));
            setActive(changesTab.id);
          }}
          recent={recent}
          busy={busy || !!destination || !!pending || !!creating}
          error={error}
          dismissError={() => setError("")}
          localAvailable={isTauri()}
          choose={(id) => void choose(id)}
          onRevokeTrust={(id) => void revokeTrust(id)}
          create={setCreating}
          close={() => navigation.close("navigation")}
          currentProject={changesTab?.title}
        />
      )}
      {creating && (
        <Create
          initial={creating}
          close={() => setCreating(null)}
          created={(choice) => {
            setCreating(null);
            void routeChoice(choice, projectTabs.length > 0);
          }}
        />
      )}
      {destination && (
        <OpenLocation
          choice={destination}
          decide={(location) => void chooseLocation(location)}
        />
      )}
      {pending && (
        <Trust
          choice={pending}
          decide={(trust, remember) => void decide(trust, remember)}
        />
      )}
    </>
  );
}
