import { useEffect, useRef, useState } from "react";
import { Archive, RefreshCw, Trash2 } from "lucide-react";
import { stash, type StashEntry, type StashAction } from "../../ipc/stash";
import { errorText, type Snapshot, type Patch } from "../../ipc/repository";
import { PatchViewer } from "../PatchViewer";
import "./stash.css";

type Props = {
  root: Snapshot;
  close: () => void;
  refresh: () => Promise<void>;
};
export function Stash({ root, close, refresh }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const flight = useRef(false);
  const [entries, setEntries] = useState<StashEntry[]>([]);
  const [entry, setEntry] = useState<StashEntry | null>(null);
  const [patch, setPatch] = useState<Patch | null>(null);
  const [message, setMessage] = useState("");
  const [include, setInclude] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [conflicts, setConflicts] = useState<string[]>([]);
  const [confirm, setConfirm] = useState<StashEntry | null>(null);
  const [revision, setRevision] = useState(0);
  const tracked = root.files.filter((f) => f.xy !== "??").length;
  const untracked = root.files.length - tracked;
  const blocked =
    (!!root.operation && root.operation.kind !== "idle") ||
    !root.head ||
    root.files.some((f) => f.xy.includes("U") || ["AA", "DD"].includes(f.xy));
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    let active = true;
    setBusy(true);
    setConfirm(null);
    setEntry(null);
    setEntries([]);
    void stash
      .list(root)
      .then((list) => {
        if (active) {
          setEntries(list);
          setEntry(list[0] ?? null);
        }
      })
      .catch((e) => {
        if (active) setError(errorText(e));
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [root.repoId, revision]);
  useEffect(() => {
    let active = true;
    setPatch(null);
    if (entry)
      void stash
        .diff(root, entry)
        .then((p) => {
          if (active) setPatch(p);
        })
        .catch((e) => {
          if (active) setPatch({ patch: "", message: errorText(e) });
        });
    return () => {
      active = false;
    };
  }, [root.repoId, entry]);
  async function mutate(action: StashAction) {
    if (flight.current || busy) return;
    flight.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    setConfirm(null);
    setConflicts([]);
    try {
      const result = await stash.change(root, action);
      const hash = result.oid?.slice(0, 10) ?? "";
      if (action.kind === "push") {
        setMessage("");
        setInclude(false);
        setNotice("Создан stash " + hash);
      } else if (action.kind === "drop") setNotice("Удалена запись " + hash);
      else if (result.conflicts.length) {
        setConflicts(result.conflicts);
        setNotice(
          "Конфликт при применении. Запись " +
            hash +
            " сохранена. Откройте «Конфликты» на панели изменений и проверьте индекс Git.",
        );
      } else setNotice("Изменения применены. Запись " + hash + " сохранена.");
    } catch (e) {
      setError(errorText(e));
    } finally {
      await refresh().catch((e) => setError(errorText(e)));
      setRevision((n) => n + 1);
      flight.current = false;
    }
  }
  return (
    <dialog
      className="stash-dialog"
      ref={dialog}
      aria-label="Stash"
      onCancel={(e) => {
        e.preventDefault();
        if (confirm) setConfirm(null);
        else if (!busy) close();
      }}
    >
      <header>
        <Archive size={19} />
        <h2>Stash</h2>
        <span title={root.path}>
          {root.path} · {root.branch}
        </span>
        <button
          aria-label="Обновить stash"
          disabled={busy || !!confirm}
          onClick={() => {
            setError("");
            setRevision((n) => n + 1);
          }}
        >
          <RefreshCw size={15} />
        </button>
        <button className="stash-close" disabled={busy} onClick={close}>
          Закрыть
        </button>
      </header>
      <fieldset disabled={busy || !!confirm || blocked}>
        <input
          className="stash-message"
          placeholder="Сообщение stash"
          aria-label="Сообщение stash"
          maxLength={8192}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
        />
        <label>
          <input
            className="stash-untracked"
            type="checkbox"
            checked={include}
            onChange={(e) => setInclude(e.target.checked)}
          />{" "}
          Включить новые файлы ({untracked})
        </label>
        <button
          className="stash-push primary"
          disabled={!tracked && !(include && untracked)}
          onClick={() =>
            void mutate({ kind: "push", message, includeUntracked: include })
          }
        >
          Сохранить в stash
        </button>
      </fieldset>
      <p>
        Будут убраны все отслеживаемые изменения этой рабочей копии ({tracked}),
        включая индекс. Галочки коммита не учитываются.
      </p>
      {blocked && (
        <p className="stash-warning">
          {root.head
            ? "Сначала завершите текущую операцию Git или разрешите конфликты."
            : "Для stash нужен первый коммит."}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {conflicts.length > 0 && (
        <ul className="stash-warning">
          {conflicts.map((path) => (
            <li key={path}>{path}</li>
          ))}
        </ul>
      )}
      <section className="stash-content">
        <aside>
          {!entries.length && <p>{busy ? "Загрузка…" : "Нет записей stash"}</p>}
          {entries.map((item) => (
            <button
              key={item.index + item.oid}
              className="stash-entry"
              aria-pressed={item === entry}
              disabled={busy || !!confirm}
              onClick={() => {
                if (item !== entry) setPatch(null);
                setEntry(item);
                setError("");
              }}
            >
              <small>
                stash@{"{"}
                {item.index}
                {"}"} · {item.oid.slice(0, 10)}
              </small>
              {item.message}
            </button>
          ))}
        </aside>
        {entry && (
          <PatchViewer
            key={entry.oid}
            left="База"
            right="Stash"
            path={entry.message}
            patch={patch?.patch ?? ""}
            message={patch ? patch.message : "Загрузка…"}
          />
        )}
      </section>
      {confirm ? (
        <section
          role="alertdialog"
          aria-label="Удаление stash"
          className="stash-confirmation"
        >
          <p>
            Удалить запись stash@{"{"}
            {confirm.index}
            {"}"} «{confirm.message}»? Восстановление не гарантируется.
          </p>
          <code>{confirm.oid}</code>
          <button
            className="stash-cancel"
            autoFocus
            onClick={() => setConfirm(null)}
          >
            Отмена
          </button>
          <button
            className="stash-confirm"
            onClick={() =>
              void mutate({
                kind: "drop",
                index: confirm.index,
                oid: confirm.oid,
                confirmed: true,
              })
            }
          >
            Подтвердить удаление
          </button>
        </section>
      ) : (
        entry && (
          <section className="stash-actions">
            {!entry.canDrop && (
              <p className="stash-warning">
                Удаление доступно только для единственной записи stash в
                поддерживаемом формате хранения Git. Для этого списка удалите
                запись через Git после проверки её OID.
              </p>
            )}
            <button
              className="stash-drop"
              disabled={busy || blocked || !entry.canDrop}
              onClick={() => setConfirm(entry)}
            >
              <Trash2 size={15} />
              Удалить…
            </button>
            <button
              className="stash-apply primary"
              disabled={busy || blocked || !patch}
              onClick={() =>
                void mutate({
                  kind: "apply",
                  index: entry.index,
                  oid: entry.oid,
                })
              }
            >
              Применить и оставить в stash
            </button>
          </section>
        )
      )}
    </dialog>
  );
}
