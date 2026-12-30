import { useDiffDisplay } from "./diffPreferences";
import { HeaderAction } from "../shared/HeaderActionLayout";
import {
  useMemo,
  useRef,
  useState,
  useLayoutEffect,
  type ReactNode,
} from "react";
import { ArrowDown, ArrowUp, Columns2, FileCode2, Rows2 } from "lucide-react";
import { createPortal } from "react-dom";
import { pairedLines, type PatchLine } from "./patch";
import { usePatchDocument, WasmLines } from "./WasmPatch";
import "./patch.css";

export type PatchViewerProps = {
  fullContext?: boolean;
  refreshing?: boolean;
  toolbar?: HTMLElement | null;
  extraControls?: ReactNode;
  splitMode?: boolean;
  onSplitChange?: (split: boolean) => void;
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
// Keep long full-file diffs continuously scrollable while mounting only nearby
// blocks. Measured heights preserve wrapped lines when a block leaves view.
function LineBlock({
  render,
  count,
  viewport,
}: {
  render: () => ReactNode;
  count: number;
  viewport: React.RefObject<HTMLDivElement | null>;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(
    typeof IntersectionObserver === "undefined",
  );
  const [height, setHeight] = useState(count * 25);
  useLayoutEffect(() => {
    const node = host.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => setVisible(entries[0].isIntersecting),
      { root: viewport.current, rootMargin: "1000px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [viewport]);
  useLayoutEffect(() => {
    const node = host.current;
    if (!node || !visible) return;
    const measure = () => setHeight(node.getBoundingClientRect().height);
    measure();
    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(measure)
        : null;
    observer?.observe(node);
    return () => observer?.disconnect();
  }, [visible, render]);
  return (
    <div
      ref={host}
      className="patch-line-block"
      style={visible ? undefined : { height }}
    >
      {visible ? render() : null}
    </div>
  );
}
function HunkLines({
  hunk,
  split,
  viewport,
}: {
  hunk: NonNullable<ReturnType<typeof usePatchDocument>>["hunks"][number];
  split: boolean;
  viewport: React.RefObject<HTMLDivElement | null>;
}) {
  const lines = "lines" in hunk ? hunk.lines : null;
  const rows = useMemo(
    () =>
      !lines
        ? null
        : split
          ? pairedLines(lines)
          : lines.map(
              (row) => [row, null] as [PatchLine | null, PatchLine | null],
            ),
    [lines, split],
  );
  const blocks = [];
  const length =
    "doc" in hunk ? (split ? hunk.split : hunk.unified) : rows!.length;
  for (let start = 0; start < length; start += 200) {
    const count = Math.min(200, length - start);
    const render = () =>
      "doc" in hunk ? (
        <WasmLines
          key={start}
          hunk={hunk}
          split={split}
          start={start}
          count={count}
        />
      ) : (
        rows!.slice(start, start + count).map(([before, after], j) =>
          split ? (
            <div key={j} className="pair">
              <Line row={before} side="old" />
              <Line row={after} side="new" />
            </div>
          ) : (
            <Line
              key={j}
              row={before}
              side={before?.kind === "remove" ? "old" : "new"}
            />
          ),
        )
      );
    blocks.push(
      length > 1000 ? (
        <LineBlock
          key={start}
          count={count}
          viewport={viewport}
          render={render}
        />
      ) : "doc" in hunk ? (
        render()
      ) : (
        <div key={start}>{render()}</div>
      ),
    );
  }
  return <>{blocks}</>;
}
export function PatchViewer({
  fullContext = false,
  refreshing,
  toolbar,
  extraControls,
  splitMode,
  onSplitChange,
  selectionNotice,
  hunkSelection,
  patch,
  message,
  path,
  left,
  right,
}: PatchViewerProps) {
  const display = useDiffDisplay();
  const split = splitMode ?? display.split;
  const frameHunks = !split && !fullContext;
  const setSplit = onSplitChange ?? display.setSplit;
  const model = usePatchDocument(patch, fullContext);
  const source = useRef<HTMLDivElement>(null);
  if (!model) return <section className="diff real-diff" aria-busy="true" />;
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
  const controls = (
    <div className="views">
      <HeaderAction
        label="Previous"
        hint="Previous Change (Alt+↑)"
        aria-label="Previous Change"
        onClick={() => jump(-1)}
        disabled={!model.hunks.length}
      >
        <ArrowUp size={16} />
      </HeaderAction>
      <HeaderAction
        label="Next"
        hint="Next Change (Alt+↓)"
        aria-label="Next Change"
        onClick={() => jump(1)}
        disabled={!model.hunks.length}
      >
        <ArrowDown size={16} />
      </HeaderAction>
      {[true, false].map((side) => {
        const Icon = side ? Columns2 : Rows2;
        return (
          <HeaderAction
            key={String(side)}
            label={side ? "Side by side" : "Unified diff"}
            aria-pressed={split === side}
            onClick={() => setSplit(side)}
          >
            <Icon size={16} />
          </HeaderAction>
        );
      })}
      {extraControls}
    </div>
  );
  return (
    <section className="diff real-diff">
      <div className="diffbar">
        <FileCode2 size={16} />
        <strong data-hint={path}>{path}</strong>
        {refreshing && <small role="status">Refreshing…</small>}
        <span className="plus">+{model.add}</span>
        <span className="minus">−{model.del}</span>
        {toolbar ? createPortal(controls, toolbar) : controls}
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
        aria-label="Differences"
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
            Preview truncated. Only part of the changes is shown.
          </p>
        )}
        {!model.hunks.length && (
          <div className="patch-message">
            {model.metadata.length ? (
              <pre>{model.metadata.join("\n")}</pre>
            ) : (
              !message && "No differences in this comparison."
            )}
          </div>
        )}
        {model.hunks.map((hunk, i) => (
          <div key={i} className={frameHunks ? "unified-hunk" : undefined}>
            <div className="patch-hunk">
              {hunkSelection && !model.multiple && !model.truncated && (
                <input
                  type="checkbox"
                  aria-label={"Include hunk " + (i + 1)}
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
            <HunkLines hunk={hunk} split={split} viewport={source} />
          </div>
        ))}
      </div>
    </section>
  );
}
