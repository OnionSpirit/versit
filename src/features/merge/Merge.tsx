import { useEffect, useRef, useState } from "react";
import { history, type Branch } from "../../ipc/history";
import { merge, type MergeAction, type MergePreview } from "../../ipc/merge";
import { errorText, type Entry, type Snapshot } from "../../ipc/repository";
import "./merge.css";
export function Merge({
  root,
  close,
  refresh,
  resolve,
  errorMessage,
}: {
  root: Snapshot;
  close: () => void;
  refresh: () => Promise<void>;
  resolve: (file: Entry) => void;
  errorMessage?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const flight = useRef(false);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [source, setSource] = useState("");
  const [preview, setPreview] = useState<MergePreview | null>(null);
  const [confirmation, setConfirmation] = useState<{
    kind: "continue" | "abort";
    token: string;
    generation: string;
    files: Entry[];
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const state = root.operation;
  const idle = state?.kind === "idle";
  const version = root.repoId + "/" + root.generation + "/" + state?.token;
  const currentVersion = useRef(version);
  currentVersion.current = version;
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    let live = true;
    setPreview(null);
    setConfirmation(null);
    void history
      .branches(root.repoId)
      .then((list) => {
        if (live)
          setBranches(
            list.filter((b) => b.kind !== "tag" && !b.current && !b.readOnly),
          );
      })
      .catch((e) => {
        if (live) setError(errorText(e));
      });
    return () => {
      live = false;
    };
  }, [root.repoId, root.generation, state?.token]);
  async function mutate(action: MergeAction) {
    if (flight.current) return;
    flight.current = true;
    setBusy(true);
    setError("");
    try {
      await merge.change(root, action);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setPreview(null);
      setConfirmation(null);
      await refresh().catch((e) => setError(errorText(e)));
      flight.current = false;
      setBusy(false);
    }
  }
  async function inspect() {
    if (flight.current || !source) return;
    flight.current = true;
    setBusy(true);
    setError("");
    const started = currentVersion.current;
    try {
      const next = await merge.preview(root, source);
      if (started === currentVersion.current) setPreview(next);
    } catch (e) {
      setError(errorText(e));
    } finally {
      flight.current = false;
      setBusy(false);
    }
  }
  const names = {
    idle: "Слияние",
    merge: "Незавершённое слияние",
    rebase: "Rebase",
    cherryPick: "Cherry-pick",
    revert: "Revert",
    unmerged: "Конфликты без операции слияния",
    unsupported: "Неподдерживаемая операция",
  };
  return (
    <dialog
      ref={dialog}
      className="merge-dialog"
      aria-label="Слияние"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) {
          if (confirmation) setConfirmation(null);
          else close();
        }
      }}
    >
      <header>
        <h2>{state ? names[state.kind] : "Проверка состояния Git"}</h2>
        <button
          className="merge-refresh"
          disabled={busy}
          onClick={() => {
            setError("");
            setPreview(null);
            setConfirmation(null);
            void refresh().catch((e) => setError(errorText(e)));
          }}
        >
          Обновить
        </button>
        <button className="merge-close" disabled={busy} onClick={close}>
          Закрыть
        </button>
      </header>
      <p>
        {root.path} · {root.branch}
      </p>
      <p>
        HEAD <code>{state?.head ?? root.head ?? "Нет коммита"}</code>
      </p>
      {state?.other && (
        <p>
          {state.kind === "rebase"
            ? "Повторно применяемый коммит"
            : "Другая сторона"}{" "}
          <code>{state.other}</code>
        </p>
      )}
      {state?.kind === "rebase" && (
        <p>
          Сторона ours — текущая база rebase (HEAD). Сторона theirs — повторно
          применяемый коммит.
        </p>
      )}
      {state?.diagnostic && <p role="status">{state.diagnostic}</p>}
      {(error || errorMessage) && <p role="alert">{error || errorMessage}</p>}
      {idle && (
        <fieldset disabled={busy}>
          <label>
            Источник{" "}
            <select
              className="merge-source"
              value={source}
              onChange={(e) => {
                setSource(e.target.value);
                setPreview(null);
              }}
            >
              <option value="">Выберите ветку</option>
              {branches.map((b) => (
                <option key={b.refName} value={b.refName}>
                  {b.refName}
                </option>
              ))}
            </select>
          </label>
          <button
            className="merge-preview"
            disabled={!source}
            onClick={() => void inspect()}
          >
            Проверить слияние
          </button>
          <p>
            Начать слияние можно из чистой рабочей копии. Проверьте и сохраните
            локальные изменения.
          </p>
        </fieldset>
      )}
      {idle && preview && (
        <section className="merge-preview-details">
          <p>
            Источник <code>{preview.source}</code>
          </p>
          <p>
            Коммит <code>{preview.oid}</code>
          </p>
          <p>
            Текущий коммит <code>{preview.head}</code>
          </p>
          <p>
            {preview.mode === "fastForward"
              ? "Fast-forward переместит HEAD без merge-коммита."
              : preview.mode === "upToDate"
                ? "Уже объединено."
                : "Git подготовит слияние. Merge-коммит требует отдельного подтверждения."}
          </p>
          <p>
            Пути, изменённые в источнике относительно общей базы. При слиянии
            возможны конфликты.
          </p>
          <ul>
            {preview.paths.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
          <button
            className="merge-start primary"
            disabled={busy || preview.mode === "upToDate"}
            onClick={() =>
              void mutate({
                kind: "start",
                source: preview.source,
                token: preview.token,
              })
            }
          >
            Начать слияние
          </button>
        </section>
      )}
      {!!state?.conflicts.length && (
        <section>
          <h3>Нерешённые пути</h3>
          <ul>
            {state.conflicts.map((p) => {
              const matches = root.files.filter((f) => f.path === p);
              const file =
                state.kind !== "unsupported" && matches.length === 1
                  ? matches[0]
                  : undefined;
              return (
                <li key={p}>
                  {p}{" "}
                  {file ? (
                    <button
                      className="merge-resolve"
                      disabled={busy}
                      onClick={() => resolve(file)}
                    >
                      Разрешить
                    </button>
                  ) : (
                    <span>Разрешите средствами Git и обновите список.</span>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {state?.kind === "unmerged" && (
        <p>
          Разрешите конфликты и отдельно отметьте пути решёнными. Продолжение
          слияния недоступно. Запись stash при apply сохраняется.
        </p>
      )}
      {confirmation &&
      state &&
      confirmation.token === state.token &&
      confirmation.generation === root.generation ? (
        <section
          role="alertdialog"
          aria-label={
            confirmation.kind === "abort"
              ? "Отмена слияния"
              : "Завершение слияния"
          }
        >
          <p>
            {confirmation.kind === "abort"
              ? "Git попытается отменить слияние. Изменения в затронутых файлах и результаты разрешения конфликтов могут быть потеряны. Скопируйте нужные правки перед подтверждением."
              : "Будет создан merge-коммит из всего текущего индекса. Проверьте подготовленные пути. Галочки Changelists не учитываются."}
          </p>
          <p>
            HEAD <code>{state.head}</code>
          </p>
          <ul>
            {confirmation.files
              .filter(
                (f) =>
                  confirmation.kind === "abort" ||
                  (f.xy !== "??" && f.xy[0] !== "."),
              )
              .map((f) => (
                <li key={f.id}>{f.path}</li>
              ))}
          </ul>
          <button
            autoFocus
            disabled={busy}
            onClick={() => setConfirmation(null)}
          >
            Вернуться
          </button>
          <button
            className="merge-confirm"
            disabled={busy}
            onClick={() =>
              void mutate({
                kind: confirmation.kind,
                token: confirmation.token,
                confirmed: true,
              })
            }
          >
            {confirmation.kind === "abort"
              ? "Подтвердить отмену"
              : "Создать merge-коммит"}
          </button>
        </section>
      ) : (
        <section className="merge-actions">
          {state?.canContinue && state.kind === "merge" && (
            <button
              className="merge-continue primary"
              disabled={busy}
              onClick={() =>
                setConfirmation({
                  kind: "continue",
                  token: state.token,
                  generation: root.generation,
                  files: root.files,
                })
              }
            >
              Завершить слияние…
            </button>
          )}
          {state?.canAbort && state.kind === "merge" && (
            <button
              className="merge-abort"
              disabled={busy}
              onClick={() =>
                setConfirmation({
                  kind: "abort",
                  token: state.token,
                  generation: root.generation,
                  files: root.files,
                })
              }
            >
              Отменить слияние…
            </button>
          )}
        </section>
      )}
    </dialog>
  );
}
