import { useMemo, useState } from "react";
import type { Sides } from "../../ipc/editor";
import type { MergeState } from "../../ipc/merge";
import { blocks, type Block } from "./blocks";

export function ConflictPanel({
  sides,
  state,
  text,
  disabled,
  accept,
}: {
  sides: Sides;
  state?: MergeState;
  text: string;
  disabled: boolean;
  accept: (block: Block, insert: string) => void;
}) {
  const found = useMemo(() => blocks(text), [text]);
  const [selected, setSelected] = useState(0);
  const index = Math.min(selected, found.length - 1);
  const current = found[index];
  const rebase = state?.kind === "rebase";
  const ours = rebase
    ? "База rebase"
    : state?.kind === "unmerged"
      ? "Стадия 2"
      : "HEAD";
  const theirs = rebase
    ? "Применяемый коммит"
    : state?.kind === "revert"
      ? "Родитель отменяемого коммита"
      : state?.kind === "unmerged"
        ? "Стадия 3"
        : "Входящие изменения";
  const [whole, setWhole] = useState(false);
  return (
    <section className="conflict-panel">
      <div className="block-tools">
        {current ? (
          <>
            <button
              aria-label="Предыдущий конфликт"
              disabled={index <= 0}
              onClick={() => setSelected(index - 1)}
            >
              ↑
            </button>
            <span>
              Блок {index + 1} из {found.length}
            </span>
            <button
              aria-label="Следующий конфликт"
              disabled={index >= found.length - 1}
              onClick={() => setSelected(index + 1)}
            >
              ↓
            </button>
          </>
        ) : (
          <span>Проверьте результат перед добавлением в индекс.</span>
        )}
        <label>
          <input
            type="checkbox"
            checked={whole}
            onChange={(e) => setWhole(e.target.checked)}
          />{" "}
          Файлы целиком
        </label>
        <details>
          <summary>База · {sides.base.oid.slice(0, 10)}</summary>
          <pre>{sides.base.text}</pre>
        </details>
      </div>
      <div className="conflict-sides">
        {(["ours", "theirs"] as const).map((key) => {
          const rev =
            state?.kind === "unmerged"
              ? null
              : key === "ours"
                ? state?.head
                : state?.kind === "revert"
                  ? null
                  : state?.other;
          return (
            <section key={key}>
              <strong title={rev ?? undefined}>
                {key === "ours" ? ours : theirs} {rev?.slice(0, 10)}
              </strong>
              <small title={sides[key].oid}>
                {" "}
                · blob {sides[key].oid.slice(0, 10)}
              </small>
              <pre>{current && !whole ? current[key] : sides[key].text}</pre>
              {current && !whole && (
                <button
                  className={"accept-" + key}
                  disabled={disabled}
                  onClick={() => accept(current, current[key])}
                >
                  Принять блок {key === "ours" ? "слева" : "справа"}
                </button>
              )}
            </section>
          );
        })}
      </div>
      <strong>Результат · рабочий файл</strong>
    </section>
  );
}
