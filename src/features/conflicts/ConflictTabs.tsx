import { observe, viewRef, viewState } from "@ui/bindings";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { CircleAlert, ExternalLink, Undo2 } from "@ui/icons";
import {
  conflictWindows,
  openConflictWindow,
  requestConflictAbort,
} from "../../ipc/windows";
import { errorText, type Project } from "../../ipc/repository";
import type { Tab } from "../../tabs";
import { useAttachedDropdown } from "../../shared/useAttachedDropdown";
import { RepositoryLabel } from "../../shared/ScrollingLabel";
import { ErrorNotice } from "../../shared/ErrorNotice";
import "./conflict-tabs.css";

export function ConflictTabs({
  projects,
}: {
  projects: Record<string, Project>;
}) {
  const [windows, setWindows] = viewState<Tab[]>([]);
  const [open, setOpen] = viewState(false);
  const [busy, setBusy] = viewState(false);
  const [error, setError] = viewState("");
  const trigger = viewRef<HTMLButtonElement>(null);
  const menu = viewRef<HTMLDivElement>(null);
  const entries = windows
    .map((tab) => ({
      tab,
      root: projects[tab.projectId]?.roots.find(
        (root) => root.repoId === tab.repoId,
      ),
    }))
    .filter(
      ({ root }) =>
        !root || (root.operation?.kind !== "idle" && !!root.operation),
    );
  useAttachedDropdown(open && entries.length > 0, trigger, menu, "left", "up");
  observe(() => {
    if (!entries.length) setOpen(false);
  }, [entries.length]);
  observe(() => {
    if (!isTauri()) return;
    let live = true;
    let request = 0;
    async function refresh() {
      const current = ++request;
      try {
        const next = await conflictWindows();
        if (live && current === request) setWindows(next);
      } catch (problem) {
        if (live && current === request) setError(errorText(problem));
      }
    }
    const changed = listen("conflict-windows-changed", () => void refresh());
    void changed.then(() => refresh());
    return () => {
      live = false;
      void changed.then((stop) => stop());
    };
  }, []);
  observe(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLButtonElement>("button:enabled")?.focus();
    function outside(event: PointerEvent) {
      if (
        !menu.current?.contains(event.target as Node) &&
        !trigger.current?.contains(event.target as Node)
      )
        setOpen(false);
    }
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  function close() {
    setOpen(false);
    trigger.current?.focus();
  }
  async function act(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action();
      close();
    } catch (problem) {
      setError(errorText(problem));
    } finally {
      setBusy(false);
    }
  }
  if (!entries.length) return null;
  return (
    <div className="conflict-tabs">
      <button
        ref={trigger}
        className="conflict-tabs-trigger attached-trigger"
        aria-label="Open conflicts"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={(event) => {
          if (["ArrowUp", "ArrowDown"].includes(event.key)) {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        <CircleAlert size={19} aria-hidden="true" />
      </button>
      {open && (
        <div
          ref={menu}
          className="conflict-tabs-menu attached-dropdown"
          role="menu"
          aria-label="Open conflicts"
          onBlur={(event) => {
            if (
              event.relatedTarget &&
              !menu.current?.contains(event.relatedTarget as Node) &&
              !trigger.current?.contains(event.relatedTarget as Node)
            )
              setOpen(false);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              close();
            }
            if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key))
              return;
            event.preventDefault();
            const buttons = Array.from(
              menu.current?.querySelectorAll<HTMLButtonElement>(
                "button:enabled",
              ) ?? [],
            );
            const index = buttons.indexOf(
              document.activeElement as HTMLButtonElement,
            );
            const next =
              event.key === "Home"
                ? 0
                : event.key === "End"
                  ? buttons.length - 1
                  : (index +
                      (event.key === "ArrowDown" ? 1 : -1) +
                      buttons.length) %
                    buttons.length;
            buttons[next]?.focus();
          }}
        >
          <span className="attached-join" aria-hidden="true" />
          <div className="conflict-tabs-scroll">
            {entries.map(({ tab, root }) => {
              const kind = root?.operation?.kind;
              const operation =
                kind === "dropRestore"
                  ? "Restore local changes after Drop"
                  : kind === "cherryPick"
                    ? "Cherry-pick"
                    : kind === "rebase"
                      ? "Rebase"
                      : kind === "revert"
                        ? "Revert"
                        : kind === "merge"
                          ? "Merge"
                          : "Conflict";
              const canAbort =
                !!root?.operation?.canAbort &&
                [
                  "merge",
                  "rebase",
                  "cherryPick",
                  "revert",
                  "dropRestore",
                ].includes(kind ?? "");
              const name = root?.path.split(/[\\/]/).at(-1) ?? tab.title;
              return (
                <div key={tab.id} className="conflict-tabs-entry">
                  <div className="conflict-tabs-name">
                    <RepositoryLabel name={name} branch={root?.branch} />
                    <small>{operation}</small>
                  </div>
                  <button
                    role="menuitem"
                    aria-label={
                      "Abort " + operation.toLowerCase() + " in " + name
                    }
                    disabled={busy || !canAbort}
                    onClick={() =>
                      void act(() =>
                        requestConflictAbort(
                          root!.repoId,
                          root!.generation,
                          root!.operation!.token,
                        ),
                      )
                    }
                  >
                    <Undo2 size={16} />
                    <span>Abort</span>
                  </button>
                  <button
                    role="menuitem"
                    aria-label={"Focus conflicts in " + name}
                    disabled={busy}
                    onClick={() =>
                      void act(() => openConflictWindow(tab.repoId!))
                    }
                  >
                    <ExternalLink size={16} />
                    <span>Open window</span>
                  </button>
                </div>
              );
            })}
            {error && (
              <ErrorNotice message={error} onDismiss={() => setError("")} />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
