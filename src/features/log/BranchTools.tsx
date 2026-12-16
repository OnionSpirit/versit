import { useEffect, useRef, useState } from "react";
import {
  history,
  type Branch,
  type BranchAction,
  type ChangedFile,
  type Comparison,
} from "../../ipc/history";
import { errorText, type Snapshot, type Patch } from "../../ipc/repository";
import { PatchViewer } from "../PatchViewer";

type Props = {
  root: Snapshot;
  branches: Branch[];
  oid?: string;
  changed: () => Promise<void>;
};
export function BranchTools({ root, branches, oid, changed }: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const flight = useRef(false);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [mode, setMode] = useState("create");
  const [branch, setBranch] = useState("");
  const [upstream, setUpstream] = useState("");
  const [switchNew, setSwitchNew] = useState(true);
  const [base, setBase] = useState("");
  const [tip, setTip] = useState("");
  const [comparison, setComparison] = useState<
    (Comparison & { baseName: string; tipName: string }) | null
  >(null);
  const [files, setFiles] = useState<ChangedFile[]>([]);
  const [file, setFile] = useState<ChangedFile>();
  const [patch, setPatch] = useState<Patch | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const local = branches.filter((b) => b.kind === "local");
  const refs = branches.filter((b) => b.kind !== "tag");
  const selected = local.find((b) => b.refName === branch);
  const stateKey = JSON.stringify([
    root.repoId,
    root.head,
    root.branch,
    branches,
  ]);
  const previous = useRef(stateKey);
  useEffect(() => {
    if (previous.current !== stateKey && !flight.current) {
      setBranch("");
      setUpstream("");
      setComparison(null);
      setFile(undefined);
      if (open) setError("Ветки изменились. Выберите действие заново.");
    }
    previous.current = stateKey;
  }, [stateKey, open]);
  function clearComparison() {
    setComparison(null);
    setFile(undefined);
    setFiles([]);
  }
  const blocked =
    mode !== "create" &&
    !!selected &&
    (selected.readOnly ||
      (mode === "delete" && selected.current) ||
      (!!selected.worktree && !selected.current));
  useEffect(() => {
    if (open) dialog.current?.showModal();
  }, [open]);
  useEffect(() => {
    setOpen(false);
    setComparison(null);
  }, [root.repoId]);
  useEffect(() => {
    let live = true;
    setPatch(null);
    if (file && comparison)
      void history
        .diff(root.repoId, comparison.tip, comparison.base, file.id)
        .then((p) => {
          if (live) setPatch(p);
        })
        .catch((e) => {
          if (live) setError(errorText(e));
        });
    return () => {
      live = false;
    };
  }, [file, comparison, root.repoId]);
  async function perform() {
    if (flight.current) return;
    const chosen = selected;
    let action: BranchAction;
    if (mode === "create") {
      if (!oid) return;
      action = { kind: "create", name: name.trim(), oid, switch: switchNew };
    } else {
      if (!chosen) return;
      const context = { name: chosen.name, oid: chosen.oid };
      if (mode === "switch") action = { kind: "switch", ...context };
      else if (mode === "rename")
        action = { kind: "rename", ...context, newName: name.trim() };
      else if (mode === "delete") action = { kind: "delete", ...context };
      else {
        const target = refs.find(
          (b) => b.kind === "remote" && !b.readOnly && b.refName === upstream,
        );
        if (upstream && !target) {
          setError("Upstream изменился. Выберите ветку заново.");
          return;
        }
        action = {
          kind: "track",
          ...context,
          upstream: target?.refName ?? null,
          upstreamOid: target?.oid ?? null,
        };
      }
    }
    flight.current = true;
    setBusy(true);
    setError("");
    let succeeded = false;
    try {
      await history.changeBranch(
        root.repoId,
        root.generation,
        root.head,
        root.branch,
        action,
      );
      succeeded = true;
    } catch (e) {
      setError(errorText(e));
    } finally {
      try {
        await changed();
        if (succeeded) setOpen(false);
      } catch (e) {
        setError(
          (succeeded
            ? "Операция выполнена. Не удалось обновить состояние. "
            : "") + errorText(e),
        );
      }
      flight.current = false;
      setBusy(false);
    }
  }
  async function compare() {
    if (flight.current) return;
    flight.current = true;
    setBusy(true);
    setError("");
    setComparison(null);
    setFiles([]);
    setFile(undefined);
    try {
      const result = await history.compareBranches(root.repoId, base, tip);
      const details = await history.details(
        root.repoId,
        result.tip,
        result.base,
      );
      setComparison({ ...result, baseName: base, tipName: tip });
      setFiles(details.files);
      setFile(details.files[0]);
    } catch (e) {
      setError(errorText(e));
    } finally {
      flight.current = false;
      setBusy(false);
    }
  }
  return (
    <>
      <button
        className="branch-tools-open"
        onClick={() => {
          setOpen(true);
          setError("");
          setComparison(null);
          setFiles([]);
          setFile(undefined);
        }}
      >
        Ветки…
      </button>
      {open && (
        <dialog
          ref={dialog}
          className="branch-tools"
          onCancel={(e) => {
            e.preventDefault();
            if (!busy) setOpen(false);
          }}
        >
          <h2>Ветки · {root.path.split("/").pop()}</h2>
          <p className="branch-root">{root.path}</p>
          <p>
            {root.branch} · {root.head?.slice(0, 10) ?? "Без коммитов"}
          </p>
          <label>
            Действие{" "}
            <select
              aria-label="Действие с веткой"
              value={mode}
              disabled={busy}
              onChange={(e) => setMode(e.target.value)}
            >
              <option value="create">Создать от выбранного коммита</option>
              <option value="switch">Переключиться</option>
              <option value="rename">Переименовать</option>
              <option value="delete">Удалить слитую ветку</option>
              <option value="track">Настроить отслеживание</option>
            </select>
          </label>
          {mode === "create" ? (
            <p>Исходный коммит {oid ?? "Выберите коммит в истории"}</p>
          ) : (
            <label>
              Ветка{" "}
              <select
                aria-label="Локальная ветка"
                disabled={busy}
                value={branch}
                onChange={(e) => {
                  setBranch(e.target.value);
                  setUpstream(
                    local.find((b) => b.refName === e.target.value)?.upstream ??
                      "",
                  );
                }}
              >
                <option value="">Выберите ветку</option>
                {local.map((b) => (
                  <option
                    key={b.refName}
                    value={b.refName}
                    disabled={b.readOnly}
                  >
                    {b.name}
                    {b.current ? " ●" : ""}
                    {b.worktree ? " · " + b.worktree : ""}
                  </option>
                ))}
              </select>
            </label>
          )}
          {["create", "rename"].includes(mode) && (
            <label>
              Имя{" "}
              <input
                aria-label="Имя ветки"
                disabled={busy}
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={1024}
              />
            </label>
          )}
          {mode === "create" && (
            <label>
              <input
                type="checkbox"
                aria-label="Переключиться после создания"
                checked={switchNew}
                disabled={busy}
                onChange={(e) => setSwitchNew(e.target.checked)}
              />
              Переключиться после создания
            </label>
          )}
          {mode === "track" && (
            <label>
              Upstream{" "}
              <select
                aria-label="Upstream"
                disabled={busy}
                value={upstream}
                onChange={(e) => setUpstream(e.target.value)}
              >
                <option value="">Не отслеживать</option>
                {refs
                  .filter((b) => b.kind === "remote" && !b.readOnly)
                  .map((b) => (
                    <option key={b.refName} value={b.refName}>
                      {b.name}
                    </option>
                  ))}
              </select>
            </label>
          )}
          {mode !== "create" && selected?.worktree && (
            <p>Рабочая копия — {selected.worktree}</p>
          )}
          {mode !== "create" && selected?.upstream && (
            <p>Отслеживается {selected.upstream}</p>
          )}
          {mode === "delete" && (
            <p className="branch-warning">
              Будет удалена только локальная ссылка {selected?.name} ·{" "}
              {selected?.oid}. Она должна быть слита в текущий HEAD и свободна
              во всех рабочих копиях.
            </p>
          )}
          {blocked && (
            <p className="branch-warning">
              {selected?.current
                ? "Сначала переключитесь на другую ветку."
                : "Ветка занята в другой рабочей копии."}
            </p>
          )}
          {root.operation && root.operation.kind !== "idle" && (
            <p className="branch-warning">
              Перед изменением веток завершите текущую операцию Git или
              разрешите конфликты.
            </p>
          )}
          <button
            className="primary branch-apply"
            disabled={
              busy ||
              (!!root.operation && root.operation.kind !== "idle") ||
              (mode === "create" ? !oid || !name.trim() : !selected) ||
              (mode === "rename" && !name.trim()) ||
              blocked ||
              (mode === "track" &&
                !!upstream &&
                !refs.some(
                  (b) =>
                    b.kind === "remote" &&
                    !b.readOnly &&
                    b.refName === upstream,
                ))
            }
            onClick={perform}
          >
            {busy
              ? "Выполнение…"
              : mode === "delete"
                ? "Подтвердить удаление"
                : "Применить"}
          </button>
          <hr />
          <h3>Сравнение веток</h3>
          <label>
            База{" "}
            <select
              aria-label="База сравнения"
              disabled={busy}
              value={base}
              onChange={(e) => {
                setBase(e.target.value);
                clearComparison();
              }}
            >
              <option value="">Выберите базу</option>
              {refs.map((b) => (
                <option key={b.refName} value={b.refName}>
                  {b.kind === "remote" ? "Удалённая · " : "Локальная · "}
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Вершина{" "}
            <select
              aria-label="Вершина сравнения"
              disabled={busy}
              value={tip}
              onChange={(e) => {
                setTip(e.target.value);
                clearComparison();
              }}
            >
              <option value="">Выберите вершину</option>
              {refs.map((b) => (
                <option key={b.refName} value={b.refName}>
                  {b.kind === "remote" ? "Удалённая · " : "Локальная · "}
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          <button
            className="branch-compare"
            disabled={busy || !base || !tip || base === tip}
            onClick={compare}
          >
            Сравнить ветки
          </button>
          {comparison && (
            <section className="branch-comparison">
              <p>
                База {comparison.baseName} · {comparison.base.slice(0, 10)} →
                вершина {comparison.tipName} · {comparison.tip.slice(0, 10)}
              </p>
              <p>Общий предок {comparison.mergeBase}</p>
              <p>Показана разница деревьев базы и вершины.</p>
              {files.length === 0 && <p>Файлы не изменились</p>}
              {files.map((f) => (
                <button
                  key={f.id}
                  aria-pressed={file?.id === f.id}
                  onClick={() => setFile(f)}
                >
                  {f.status} {f.path}
                </button>
              ))}
              {file && (
                <PatchViewer
                  path={file.path}
                  left={comparison.base.slice(0, 10)}
                  right={comparison.tip.slice(0, 10)}
                  patch={patch?.patch ?? ""}
                  message={patch?.message ?? (!patch ? "Загрузка…" : null)}
                />
              )}
            </section>
          )}
          {error && <p role="alert">{error}</p>}
          <button disabled={busy} onClick={() => setOpen(false)}>
            Закрыть
          </button>
        </dialog>
      )}
    </>
  );
}
