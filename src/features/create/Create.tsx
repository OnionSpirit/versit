import { ErrorNotice } from "../../shared/ErrorNotice";
import { useEffect, useRef, useState } from "react";
import { FolderOpen } from "lucide-react";
import { creation, type Destination } from "../../ipc/create";
import { cancelTransfer, runTransfer } from "../../ipc/transfer";
import { errorText, type Choice } from "../../ipc/repository";
import "./create.css";
export function Create({
  initial,
  close,
  created,
}: {
  initial: "init" | "clone";
  close: () => void;
  created: (choice: Choice) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState(initial);
  const [url, setUrl] = useState("");
  const [destination, setDestination] = useState<Destination | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [trusted, setTrusted] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const active = useRef<string | null>(null);
  const clone = mode === "clone";
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  async function choose() {
    setError("");
    setTrusted(false);
    setBusy(true);
    try {
      setDestination(await creation.choose());
    } catch (e) {
      setError(errorText(e));
      setDestination(null);
    } finally {
      setBusy(false);
    }
  }
  async function start() {
    if (
      !trusted ||
      !destination ||
      busy ||
      active.current ||
      (clone && !url.trim())
    )
      return;
    const id = crypto.randomUUID();
    active.current = id;
    setBusy(true);
    setError("");
    setProgress(null);
    try {
      const choice = await runTransfer(id, setProgress, () =>
        creation.create(destination.id, clone ? url : null, id),
      );
      created(choice);
    } catch (e) {
      setError(
        errorText(e) + " Check the contents of the folder before trying again.",
      );
      setDestination(null);
      setTrusted(false);
    } finally {
      active.current = null;
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="create-dialog"
      aria-label="New repository"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <h2>New repository</h2>
      <fieldset disabled={busy}>
        <div className="create-mode">
          {(["init", "clone"] as const).map((value) => (
            <button
              key={value}
              aria-pressed={mode === value}
              onClick={() => {
                setMode(value);
                setTrusted(false);
                setError("");
              }}
            >
              {value === "init" ? "Initialize" : "Clone"}
            </button>
          ))}
        </div>
        {clone && (
          <label>
            Source
            <input
              type="text"
              spellCheck={false}
              autoComplete="off"
              maxLength={4096}
              placeholder="git@host:team/project.git"
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                setTrusted(false);
              }}
            />
          </label>
        )}
        <p>
          {clone
            ? "Enter an SSH or HTTPS URL without passwords or tokens, or an absolute path to a local repository. Choose an empty folder. Submodules will not be cloned."
            : "Git will create a .git directory and an initial branch named main. Existing files will stay in place and remain unstaged."}
        </p>
        <button className="pick-destination" onClick={() => void choose()}>
          <FolderOpen size={16} /> Choose folder…
        </button>
        {destination && <code>{destination.path}</code>}
        <label className="create-trust">
          <input
            type="checkbox"
            checked={trusted}
            disabled={!destination}
            onChange={(e) => setTrusted(e.target.checked)}
          />
          I trust the selected folder{clone ? " and the source" : ""}. Git
          configuration, filters and hooks can run programs.
        </label>
      </fieldset>
      {error && <ErrorNotice message={error} onDismiss={() => setError("")} />}
      {busy && active.current && (
        <section role="status">
          {clone ? "Cloning…" : "Creating…"}{" "}
          <progress max={100} value={progress ?? undefined} />
        </section>
      )}
      <div>
        {busy && active.current ? (
          <button
            onClick={() => {
              if (active.current)
                void cancelTransfer(active.current).catch((e) =>
                  setError(errorText(e)),
                );
            }}
          >
            Cancel operation
          </button>
        ) : (
          <button disabled={busy} onClick={close}>
            Close
          </button>
        )}
        <button
          className="primary create-start"
          disabled={busy || !trusted || !destination || (clone && !url.trim())}
          onClick={() => void start()}
        >
          {clone ? "Clone" : "Create"}
        </button>
      </div>
    </dialog>
  );
}
