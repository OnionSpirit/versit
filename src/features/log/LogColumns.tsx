import { commitRowHeight } from "../../theme/metrics";
import {
  Fragment,
  memo,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type HTMLAttributes,
  type ReactNode,
  type RefObject,
} from "react";
import { ScrollingLabel } from "../../shared/ScrollingLabel";
import type { Commit } from "../../ipc/history";
import type { LogColumn } from "./LogView";
import {
  logTracks,
  moveColumn,
  type Layout,
  type ColumnPreference,
} from "./logColumnLayout";
import { useColumnDrag } from "./useColumnDrag";
import "./log-columns.css";

export function LogColumns({
  count,
  lanes,
  columns,
  children,
  footer,
  list,
  ...scroller
}: HTMLAttributes<HTMLDivElement> & {
  count: number;
  lanes: number;
  columns: ColumnPreference;
  list: RefObject<HTMLDivElement | null>;
  footer?: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const { visible: names, preference } = columns;
  const [{ width, inset, gutter, titles }, setBounds] = useState({
    width: 0,
    inset: 0,
    gutter: 0,
    titles: new Map<LogColumn, number>(),
  });
  const [sizesByView, setSizesByView] = useState(() => preference.current);
  useLayoutEffect(() => {
    const rows = box.current!;
    const scroller = rows.parentElement!;
    const container = scroller.parentElement!;
    const labels = container.querySelectorAll<HTMLElement>(".log-column-title");
    const measure = () => {
      // The row may already be wider than the viewport. Measure the viewport
      // separately to avoid feeding the expanded grid back into its minimum.
      const gutter = Math.max(0, scroller.offsetWidth - rows.clientWidth);
      const width = Math.max(0, container.clientWidth - gutter);
      const inset =
        rows.getBoundingClientRect().left -
        scroller.getBoundingClientRect().left;
      // Layout widths exclude the subpixel transforms of a moving heading.
      const titles = new Map(
        names.map((name, i) => [name, labels[i].offsetWidth]),
      );
      setBounds((previous) =>
        previous.width === width &&
        previous.gutter === gutter &&
        previous.inset === inset &&
        names.every((name) => previous.titles.get(name) === titles.get(name))
          ? previous
          : { width, inset, gutter, titles },
      );
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(rows);
    observer.observe(container);
    labels.forEach((label) => observer.observe(label));
    return () => observer.disconnect();
  }, [names]);
  const key = columns.columns.filter((name) => names.includes(name)).join("/");
  const saved = sizesByView.get(key);
  const shares = saved && names.map((name) => saved.get(name)!);
  const layout = logTracks(
    names,
    width,
    lanes,
    names.map((name) => titles.get(name) ?? 0),
    shares,
  );
  function update(values?: number[]) {
    const next = new Map(preference.current);
    if (values)
      next.set(key, new Map(names.map((name, i) => [name, values[i]])));
    else next.delete(key);
    preference.current = next;
    setSizesByView(next);
  }
  return (
    <div
      className="log-columns"
      style={
        {
          "--log-inset": inset + "px",
          "--log-minimum": layout.minimum + gutter + "px",
          "--log-graph": layout.graph + "px",
          "--log-tracks": layout.widths.map((w) => w + "px").join(" "),
        } as CSSProperties
      }
    >
      <div className="log-heading-island">
        <ColumnHeading
          key={key}
          list={list}
          names={names}
          reorder={columns.reorder}
          layout={layout}
          update={update}
        />
      </div>
      <div {...scroller} ref={list}>
        <div
          className="log-rows"
          ref={box}
          style={{ height: count * commitRowHeight }}
        >
          {children}
        </div>
        {footer}
      </div>
    </div>
  );
}

function ColumnHeading({
  list,
  names,
  reorder,
  layout,
  update,
}: {
  list: RefObject<HTMLDivElement | null>;
  names: readonly LogColumn[];
  reorder: ColumnPreference["reorder"];
  layout: Layout;
  update: (values?: number[]) => void;
}) {
  const propsFor = useColumnDrag(names, reorder);
  const heading = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<LogColumn | null>(null);
  useLayoutEffect(() => {
    if (!pendingFocus.current) return;
    const label =
      heading.current?.querySelectorAll<HTMLElement>(".log-column-name")[
        names.indexOf(pendingFocus.current)
      ];
    label?.focus({ preventScroll: true });
    label?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    pendingFocus.current = null;
  }, [names]);
  const drag = useRef<{ pointer: number; x: number; layout: Layout } | null>(
    null,
  );
  const { widths, limits } = layout;
  return (
    <div
      ref={heading}
      className="log-column-heading"
      role="group"
      aria-label="Commit columns"
    >
      {names.map((name, i) => (
        <Fragment key={name}>
          <span
            {...propsFor(name)}
            className="log-column-name"
            tabIndex={names.length > 1 ? 0 : undefined}
            role="group"
            aria-label={name + " column"}
            aria-keyshortcuts={
              names.length > 1 ? "Shift+ArrowLeft Shift+ArrowRight" : undefined
            }
            aria-description={
              names.length > 1
                ? "Drag or use Shift and the left or right arrow to move"
                : undefined
            }
            onKeyDown={(event) => {
              if (
                !event.shiftKey ||
                event.altKey ||
                event.ctrlKey ||
                event.metaKey ||
                event.nativeEvent.isComposing
              )
                return;
              const delta =
                event.key === "ArrowLeft"
                  ? -1
                  : event.key === "ArrowRight"
                    ? 1
                    : 0;
              if (!delta || !names[i + delta]) return;
              event.preventDefault();
              pendingFocus.current = name;
              reorder(name, names[i + delta]);
            }}
          >
            <span className="log-column-title">{name}</span>
          </span>
          {i < names.length - 1 && (
            <div
              className="log-column-handle"
              role="separator"
              aria-orientation="vertical"
              aria-label={`Resize ${name} and ${names[i + 1]} columns`}
              aria-valuemin={limits[i]}
              aria-valuenow={Math.round(widths[i])}
              aria-valuemax={Math.round(
                widths[i] + widths[i + 1] - limits[i + 1],
              )}
              tabIndex={0}
              style={{ gridColumn: i + 2 }}
              onWheel={(event) => {
                // The grip overlays the list, so the list cannot scroll natively here.
                const rows = list.current;
                if (!rows || event.ctrlKey || event.shiftKey) return;
                const unit =
                  event.deltaMode === WheelEvent.DOM_DELTA_PAGE
                    ? rows.clientHeight
                    : event.deltaMode === WheelEvent.DOM_DELTA_LINE
                      ? commitRowHeight
                      : 1;
                rows.scrollTop += event.deltaY * unit;
              }}
              onPointerDown={(event) => {
                if (event.button !== 0 || !event.isPrimary || !layout.extra)
                  return;
                event.preventDefault();
                event.currentTarget.setPointerCapture(event.pointerId);
                drag.current = {
                  pointer: event.pointerId,
                  x: event.clientX,
                  layout,
                };
              }}
              onPointerMove={(event) => {
                const start = drag.current;
                if (
                  start?.pointer === event.pointerId &&
                  event.currentTarget.hasPointerCapture(event.pointerId)
                )
                  update(moveColumn(start.layout, i, event.clientX - start.x));
              }}
              onLostPointerCapture={(event) => {
                if (drag.current?.pointer === event.pointerId)
                  drag.current = null;
              }}
              onDoubleClick={() => update()}
              onKeyDown={(event) => {
                const step =
                  event.key === "ArrowLeft"
                    ? -12
                    : event.key === "ArrowRight"
                      ? 12
                      : event.key === "Home"
                        ? -Infinity
                        : event.key === "End"
                          ? Infinity
                          : 0;
                if (step && layout.extra) {
                  event.preventDefault();
                  event.stopPropagation();
                  update(moveColumn(layout, i, step));
                }
              }}
            />
          )}
        </Fragment>
      ))}
    </div>
  );
}

export const CommitLabels = memo(function CommitLabels({
  commit,
  visible,
  showRefs = true,
}: {
  commit: Commit;
  visible: readonly LogColumn[];
  showRefs?: boolean;
}) {
  function label(name: LogColumn) {
    switch (name) {
      case "Commit message":
        return (
          <>
            {showRefs &&
              commit.refs.map((ref) => (
                <small className="log-ref ref-badge" key={ref}>
                  {ref}
                </small>
              ))}
            <span className="log-subject">{commit.subject}</span>
          </>
        );
      case "Author":
        return <span className="log-author">{commit.author}</span>;
      case "Revision":
        return <code>{commit.oid.slice(0, 8)}</code>;
      case "Date":
        return (
          <time>{new Date(commit.timestamp * 1000).toLocaleDateString()}</time>
        );
    }
  }
  return visible.map((name) => (
    <ScrollingLabel key={name}>{label(name)}</ScrollingLabel>
  ));
});
