import { ErrorNotice } from "../../shared/ErrorNotice";
import { Tooltip } from "../../shared/Tooltip";
import { observe, viewRef } from "@ui/bindings";
import {
  ArrowLeft,
  ArrowRight,
  FolderGit2,
  FolderOpen,
  GitFork,
  GitPullRequest,
  Plus,
  X,
  ShieldOff,
} from "@ui/icons";
import { ProjectBranches } from "../log/GlobalLog";
import type { Choice, Project } from "../../ipc/repository";
import "./navigation.css";

export type NavigationProps = {
  mode: "screen" | "tile";
  recent: Choice[];
  busy: boolean;
  error?: string;
  dismissError?: () => void;
  localAvailable: boolean;
  choose: (id: string | null) => void;
  create: (mode: "init" | "clone") => void;
  close?: () => void;
  demo?: () => void;
  currentProject?: string;
  project?: Project;
  onBranch?: (repoId: string, branch: string) => void;
  onRevokeTrust?: (id: string) => void;
};

export function NavigationContent({
  recent,
  busy,
  error,
  dismissError,
  localAvailable,
  choose,
  create,
  close,
  demo,
  currentProject,
  project,
  onBranch,
  onRevokeTrust,
}: Omit<NavigationProps, "mode">) {
  return (
    <div className="navigation-content">
      <div className="navigation-heading">
        <GitFork size={30} />
        <div>
          <h1 id="navigation-title">Projects</h1>
          <p>Open a working copy or create a repository</p>
        </div>
        {close && (
          <Tooltip inline label="Close navigation">
            <button
              className="navigation-close"
              aria-label="Close navigation"

              onClick={close}
              disabled={busy}
            >
              <X size={18} />
            </button>
          </Tooltip>
        )}
      </div>
      {close && (
        <button
          className="navigation-back"
          aria-label="Return to project"
          data-hint={
            currentProject ? "Return to " + currentProject : "Return to project"
          }
          onClick={close}
          disabled={busy}
        >
          <ArrowLeft size={16} />
        </button>
      )}
      {localAvailable ? (
        <div className="navigation-actions">
          <button
            className="navigation-open"
            disabled={busy}
            onClick={() => choose(null)}
          >
            <FolderOpen size={22} />
            <strong>Open folder</strong>
            <span>Local repository</span>
          </button>
          <button disabled={busy} onClick={() => create("init")}>
            <Plus size={22} />
            <strong>Create</strong>
            <span>Git Init</span>
          </button>
          <button disabled={busy} onClick={() => create("clone")}>
            <GitPullRequest size={22} />
            <strong>Clone</strong>
            <span>Git Clone</span>
          </button>
        </div>
      ) : (
        <p className="navigation-web">
          Run Versit with pnpm tauri dev to access local files.
        </p>
      )}
      {error && <ErrorNotice message={error} onDismiss={dismissError} />}
      {project && onBranch && (
        <details className="navigation-branches">
          <summary>Browse project branches</summary>
          <fieldset disabled={busy}>
            <ProjectBranches
              roots={project.roots}
              revision={JSON.stringify([
                project.repoId,
                project.branchRevision,
                project.roots.map((r) => r.repoId),
              ])}
              onChoose={onBranch}
            />
          </fieldset>
        </details>
      )}
      {recent.length > 0 && (
        <section
          className="navigation-recent recent"
          aria-label="Recent projects"
        >
          <h2>Recent projects</h2>
          {recent.map((item) => (
            <div className="navigation-recent-entry" key={item.id}>
              <button
                disabled={busy}
                onClick={() => choose(item.id)}
                data-hint={item.path}
                aria-label={
                  (item.path.split("/").pop() || item.path) + " · " + item.path
                }
              >
                <FolderGit2 size={18} />
                <span>
                  <strong>{item.path.split("/").pop() || item.path}</strong>
                </span>
                <ArrowRight size={16} />
              </button>
              {item.remembered && onRevokeTrust && (
                <Tooltip inline label="Forget trusted folder">
                  <button
                    className="navigation-revoke"
                    aria-label={"Forget trusted folder " + item.path}

                    disabled={busy}
                    onClick={() => onRevokeTrust(item.id)}
                  >
                    <ShieldOff size={17} />
                  </button>
                </Tooltip>
              )}
            </div>
          ))}
        </section>
      )}
      {demo && (
        <button className="show-demo" disabled={busy} onClick={demo}>
          <span>View demo</span> <ArrowRight size={14} />
        </button>
      )}
    </div>
  );
}

export function Navigation({ mode, ...props }: NavigationProps) {
  const dialog = viewRef<HTMLDialogElement>(null);
  const previous = viewRef<HTMLElement | null>(null);
  function close() {
    if (props.busy) return;
    dialog.current?.close?.();
    props.close?.();
    requestAnimationFrame(() => {
      if (!document.querySelector("dialog[open]")) previous.current?.focus();
    });
  }
  observe(() => {
    if (mode !== "tile") return;
    previous.current = document.activeElement as HTMLElement | null;
    const popup = dialog.current;
    popup?.showModal();
    return () => {
      popup?.close?.();
      const target = previous.current;
      requestAnimationFrame(() => {
        if (!document.querySelector("dialog[open]")) target?.focus();
      });
    };
  }, [mode]);
  if (mode === "screen")
    return (
      <section
        className="window-workspace navigation-screen welcome"
        aria-labelledby="navigation-title"
      >
        <NavigationContent {...props} />
      </section>
    );
  return (
    <dialog
      ref={dialog}
      className="navigation-tile"
      aria-labelledby="navigation-title"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (props.busy || event.target !== dialog.current) return;
        const rect = dialog.current.getBoundingClientRect();
        if (
          event.clientX < rect.left ||
          event.clientX > rect.right ||
          event.clientY < rect.top ||
          event.clientY > rect.bottom
        )
          close();
      }}
    >
      <NavigationContent {...props} close={props.close ? close : undefined} />
    </dialog>
  );
}
