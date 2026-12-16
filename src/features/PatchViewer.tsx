import { useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Columns2, FileCode2, Rows2 } from "lucide-react";
import { pairedLines, parsePatch, type PatchLine } from "./patch";
import "./patch.css";

export type PatchViewerProps = {
  refreshing?: boolean;
  selectionNotice?: string;
  hunkSelection?: {
    disabled: boolean;
    checked: (index: number) => boolean;
    toggle: (index: number, count: number, checked: boolean) => void;
  };
  patch: string;
  message: string | null;
  path: string;
  left: string;
  right: string;
};
function Line({ row, side }: { row: PatchLine | null; side: "old" | "new" }) {
  const number = side === "old" ? row?.oldNumber : row?.newNumber;
  const kind = row?.kind;
  return (
    <div
      className={
        "line " +
        (!row
          ? "blank"
          : kind === "add"
            ? "added"
            : kind === "remove"
              ? "removed"
              : kind === "note"
                ? "patch-note"
                : "")
      }
    >
      <span className="number">{number}</span>
      <b>{kind === "add" ? "+" : kind === "remove" ? "−" : " "}</b>
      <code>{row?.text}</code>
    </div>
  );
}
export function PatchViewer({
  refreshing,
  selectionNotice,
  hunkSelection,
  patch,
  message,
  path,
  left,
  right,
}: PatchViewerProps) {
  const [split, setSplit] = useState(true);
  const model = useMemo(() => parsePatch(patch), [patch]);
  const source = useRef<HTMLDivElement>(null);
  function jump(direction: number) {
    const container = source.current;
    if (!container) return;
    const entries = Array.from(
      container.querySelectorAll<HTMLElement>(".patch-hunk"),
    );
    const start = container.getBoundingClientRect().top;
    const candidates = entries.filter((el) =>
      direction > 0
        ? el.getBoundingClientRect().top > start + 5
        : el.getBoundingClientRect().top < start - 5,
    );
    const next = direction > 0 ? candidates[0] : candidates.at(-1);
    if (next) container.scrollTop += next.getBoundingClientRect().top - start;
  }
  return (
    <section className="diff real-diff">
      <div className="diffbar">
        <FileCode2 size={16} />
        <strong title={path}>{path}</strong>
        {refreshing && <small role="status">Обновление…</small>}
        <span className="plus">+{model.add}</span>
        <span className="minus">−{model.del}</span>
        <div className="views">
          <button
            aria-label="Предыдущий фрагмент"
            title="Предыдущий фрагмент (Alt+↑)"
            onClick={() => jump(-1)}
            disabled={!model.hunks.length}
          >
            <ArrowUp size={16} />
          </button>
          <button
            aria-label="Следующий фрагмент"
            title="Следующий фрагмент (Alt+↓)"
            onClick={() => jump(1)}
            disabled={!model.hunks.length}
          >
            <ArrowDown size={16} />
          </button>
          {[true, false].map((side) => {
            const Icon = side ? Columns2 : Rows2;
            const label = side ? "Рядом" : "Единый diff";
            return (
              <button
                key={label}
                aria-label={label}
                title={label}
                aria-pressed={split === side}
                onClick={() => setSplit(side)}
              >
                <Icon size={16} />
              </button>
            );
          })}
        </div>
      </div>
      <div className="sides">
        <span>{split ? left : left + " → " + right}</span>
        {split && <span>{right}</span>}
      </div>
      <div
        className="source"
        ref={source}
        key={path + left + right + split}
        tabIndex={0}
        aria-label="Различия"
        onKeyDown={(e) => {
          if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
            e.preventDefault();
            jump(e.key === "ArrowDown" ? 1 : -1);
          }
        }}
      >
        {selectionNotice && (
          <p className="patch-message" role="status">
            {selectionNotice}
          </p>
        )}
        {message && (
          <p className="patch-message" role="status">
            {message}
          </p>
        )}
        {model.truncated && (
          <p className="patch-message" role="status">
            Предпросмотр сокращён. Показана часть изменений.
          </p>
        )}
        {!model.hunks.length && (
          <div className="patch-message">
            {model.metadata.length ? (
              <pre>{model.metadata.join("\n")}</pre>
            ) : (
              !message && "В выбранном сравнении изменений нет."
            )}
          </div>
        )}
        {model.hunks.map((hunk, i) => (
          <div key={i}>
            <div className="patch-hunk">
              {hunkSelection && !model.multiple && !model.truncated && (
                <input
                  type="checkbox"
                  aria-label={"Включить фрагмент " + (i + 1)}
                  checked={hunkSelection.checked(i)}
                  disabled={hunkSelection.disabled}
                  onChange={(e) =>
                    hunkSelection.toggle(
                      i,
                      model.hunks.length,
                      e.target.checked,
                    )
                  }
                />
              )}
              {model.multiple && hunk.fileHeader + " · "}
              {hunk.header}
            </div>
            {split
              ? pairedLines(hunk.lines).map(([before, after], j) => (
                  <div key={j} className="pair">
                    <Line row={before} side="old" />
                    <Line row={after} side="new" />
                  </div>
                ))
              : hunk.lines.map((row, j) => (
                  <Line
                    key={j}
                    row={row}
                    side={row.kind === "remove" ? "old" : "new"}
                  />
                ))}
          </div>
        ))}
      </div>
    </section>
  );
}
