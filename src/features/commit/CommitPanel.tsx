import { useEffect, useRef, useState } from "react";
import { GitCommitHorizontal, ExternalLink } from "lucide-react";
import {
  commits,
  type Selection,
  type Info,
  type Preview,
  type Drafts as Draft,
} from "../../ipc/commit";
import { useTabState } from "../../tabs";
import { errorText, type Snapshot } from "../../ipc/repository";
import "./commit.css";

type Props = {
  root: Snapshot;
  selection: Selection;
  tabId: string;
  onBusy: (busy: boolean) => void;
  onSuccess: (oid: string) => void;
  disabled: boolean;
  openHistory: (repoId: string, oid: string) => void;
};
export function CommitPanel(props: Props) {
  // A worktree change remounts drafts and invalidates all pending requests.
  return <Panel key={props.root.repoId} {...props} />;
}
function Panel({
  root,
  selection,
  tabId,
  onBusy,
  onSuccess,
  disabled,
  openHistory,
}: Props) {
  const [draft, setDraft] = useTabState<Draft>(tabId, "draft-" + root.path, {
    message: "",
    amend: "",
    head: null,
  });
  const [amend, setAmend] = useState(false);
  const [info, setInfo] = useState<Info | null>(null);
  const infoKey = useRef("");
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewHead, setPreviewHead] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const live = useRef(true);
  const flight = useRef(false);
  const edited = useRef(false);
  const saving = useRef<Promise<void>>(Promise.resolve());
  const latest = useRef(root);
  latest.current = root;
  useEffect(() => {
    live.current = true;
    void commits
      .drafts(root)
      .then((value) => {
        if (live.current && !edited.current) setDraft(value);
      })
      .catch((e) => {
        if (live.current) setError(errorText(e));
      })
      .finally(() => {
        if (live.current) setReady(true);
      });
    return () => {
      live.current = false;
      onBusy(false);
    };
  }, []);
  useEffect(() => {
    let current = true;
    const key = JSON.stringify([root.repoId, root.branch, root.head]);
    if (infoKey.current !== key) setInfo(null);
    infoKey.current = key;
    void commits
      .info(root)
      .then((value) => {
        if (current) setInfo(value);
      })
      .catch((e) => {
        if (current) setError(errorText(e));
      });
    return () => {
      current = false;
    };
  }, [root.repoId, root.head, root.branch, root.generation]);
  useEffect(() => {
    if (amend && draft.head !== root.head) {
      setAmend(false);
      setPreview(null);
      setBusy(false);
      flight.current = false;
      onBusy(false);
      setError("HEAD изменился. Проверьте состав коммита заново.");
    }
  }, [root.head, amend, draft.head]);
  useEffect(() => {
    if (!ready || !edited.current) return;
    saving.current = saving.current
      .catch(() => {})
      .then(() => commits.saveDrafts(root, draft))
      .catch((e) => {
        if (live.current) setError(errorText(e));
      });
  }, [draft, ready]);
  useEffect(() => {
    if (preview) dialog.current?.showModal();
  }, [preview]);
  function change(value: Partial<Draft>) {
    edited.current = true;
    setDraft({ ...draft, ...value });
  }
  function toggle(value: boolean) {
    if (value && info) {
      if (draft.head !== root.head)
        change({ amend: info.message, head: root.head });
      setAmend(true);
    } else setAmend(false);
    setError("");
  }
  function finish() {
    flight.current = false;
    setBusy(false);
    onBusy(false);
  }
  function cancel() {
    if (busy) return;
    setPreview(null);
    onBusy(false);
  }
  async function prepare() {
    if (flight.current) return;
    flight.current = true;
    setBusy(true);
    onBusy(true);
    setError("");
    setSuccess("");
    const expected = root.head;
    try {
      const result = await commits.preview(
        root,
        selection,
        amend,
        amend ? draft.amend : draft.message,
      );
      if (!live.current) return;
      if (latest.current.head !== expected)
        throw Error("HEAD изменился. Создайте новый предпросмотр.");
      setPreviewHead(expected);
      setPreview(result);
    } catch (e) {
      if (live.current) {
        setError(errorText(e));
        onBusy(false);
      }
    } finally {
      if (live.current) {
        flight.current = false;
        setBusy(false);
      }
    }
  }
  async function create() {
    if (flight.current || !preview) return;
    if (root.head !== previewHead) {
      setError("HEAD изменился. Создайте новый предпросмотр.");
      setPreview(null);
      onBusy(false);
      return;
    }
    flight.current = true;
    setBusy(true);
    onBusy(true);
    setError("");
    try {
      await saving.current;
      const oid = await commits.create(root, preview.token);
      if (!live.current) return;
      setPreview(null);
      setSuccess(oid);
      setAmend(false);
      const next = amend
        ? { ...draft, amend: "", head: null }
        : { message: "", amend: "", head: null };
      setDraft(next);
      edited.current = false;
      onSuccess(oid);
      await saving.current.catch(() => {});
      await commits.saveDrafts(root, next).catch((e) => {
        if (live.current)
          setError(
            "Коммит создан. Не удалось очистить черновик. " + errorText(e),
          );
      });
    } catch (e) {
      if (live.current) {
        setPreview(null);
        setError(errorText(e));
      }
    } finally {
      if (live.current) finish();
    }
  }
  const message = amend ? draft.amend : draft.message;
  const count = Object.keys(selection).length;
  const blocked = disabled || busy || !ready || !info?.canCommit;
  return (
    <section className="real-commit" aria-label="Подготовка коммита">
      <div className="commit-title">
        <strong>
          <GitCommitHorizontal size={16} />
          Коммит
        </strong>
        <label>
          <input
            type="checkbox"
            checked={amend}
            disabled={blocked || !root.head}
            onChange={(e) => toggle(e.target.checked)}
          />
          Amend
        </label>
      </div>
      <div className="commit-target" title={root.path}>
        {root.path.split("/").pop()} · {root.branch}
      </div>
      {amend && (
        <details className="amend-files">
          <summary>
            Последний коммит {root.head?.slice(0, 8)} ·{" "}
            {info?.files.length ?? 0} файлов
          </summary>
          <ul>
            {info?.files.map((path) => (
              <li key={path}>{path}</li>
            ))}
          </ul>
        </details>
      )}
      {amend && info?.published && (
        <p className="commit-warning">
          Коммит уже известен удалённой ветке. Amend перепишет его историю.
        </p>
      )}
      {!amend &&
        draft.message &&
        draft.branch &&
        draft.branch !== root.branch && (
          <p className="commit-warning">Черновик из ветки {draft.branch}</p>
        )}
      <textarea
        aria-label="Сообщение коммита"
        placeholder="Сообщение коммита"
        value={message}
        disabled={busy || !!preview || !ready}
        onChange={(e) =>
          change(
            amend
              ? { amend: e.target.value }
              : { message: e.target.value, branch: root.branch },
          )
        }
      />
      <div className="commit-count">Выбрано файлов · {count}</div>
      {info?.reason && <p className="commit-warning">{info.reason}</p>}
      {error && (
        <p role="alert" className="commit-error">
          {error}
        </p>
      )}
      {success && (
        <button
          className="commit-success"
          title={success}
          onClick={() => openHistory(root.repoId, success)}
        >
          Создан {success.slice(0, 10)} <ExternalLink size={13} />
        </button>
      )}
      <button
        className="primary commit-action"
        disabled={blocked || !!preview || !message.trim() || (!count && !amend)}
        onClick={prepare}
      >
        {busy ? "Подготовка…" : amend ? "Проверить Amend" : "Проверить коммит"}
      </button>
      {preview && (
        <dialog
          ref={dialog}
          className="commit-confirm"
          aria-labelledby="confirm-title"
          onCancel={(e) => {
            e.preventDefault();
            cancel();
          }}
        >
          <h2 id="confirm-title">
            {amend ? "Подтвердить Amend" : "Подтвердить коммит"}
          </h2>
          <p>
            {root.path} · {root.branch}
          </p>
          <pre className="preview-message">{message}</pre>
          {!!preview.mixed?.length && (
            <p className="commit-warning">
              Выбраны файлы целиком. Версия с диска заменит их подготовленную
              версию в индексе. Изменения, оставшиеся только в индексе, будут
              потеряны. Проверьте эти пути — {preview.mixed.join(", ")}.
            </p>
          )}
          {preview.published && amend && (
            <p className="commit-warning">
              Вы изменяете коммит, известный удалённой ветке.
            </p>
          )}
          {amend && (
            <details>
              <summary>Уже в HEAD · {root.head?.slice(0, 10)}</summary>
              <ul>
                {info?.files.map((path) => (
                  <li key={path}>{path}</li>
                ))}
              </ul>
            </details>
          )}
          <details open>
            <summary>
              {amend ? "Дополнительные изменения" : "Состав коммита"} ·{" "}
              {preview.files.length} файлов
            </summary>
            <ul>
              {preview.files.map((path) => (
                <li key={path}>{path}</li>
              ))}
            </ul>
          </details>
          <pre className="commit-patch" tabIndex={0}>
            {preview.patch || "Содержимое файлов не меняется."}
          </pre>
          <div>
            <button disabled={busy} onClick={cancel}>
              Отмена
            </button>
            <button className="primary" disabled={busy} onClick={create}>
              {busy
                ? "Создание…"
                : amend
                  ? "Применить Amend"
                  : "Создать коммит"}
            </button>
          </div>
        </dialog>
      )}
    </section>
  );
}
