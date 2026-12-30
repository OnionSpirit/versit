import {
  observe,
  uniqueId,
  afterLayout,
  viewRef,
  viewState,
  portal,
  native,
} from "@ui/bindings";
import { commitRowHeight, readMetric } from "../../theme/metrics";
import type { GraphRow } from "./graph";
import { graphInset, graphLaneWidth, graphX } from "./graphMetrics";
import "./graph-cell.css";

const GraphLanes = native<{
  row: GraphRow;
  lanes: number;
  color?: (lane: number) => string;
  fixedSpacing: boolean;
  interactive: boolean;
  rowHeight: number;
  inset: number;
  laneWidth: number;
  children?: unknown;
}>("$lanes");

export function GraphCell({
  row,
  lanes,
  repository,
  fixedSpacing = false,
  color,
}: {
  row: GraphRow;
  lanes: number;
  repository?: string;
  fixedSpacing?: boolean;
  color?: (lane: number) => string;
}) {
  const fill =
    color?.(row.lane) ??
    "var(" +
      ["--blue", "--mauve", "--green", "--peach", "--teal", "--red"][
        row.lane % 6
      ] +
      ")";
  return (
    <GraphLanes
      row={row}
      lanes={lanes}
      color={color}
      fixedSpacing={fixedSpacing}
      interactive={repository !== undefined}
      rowHeight={commitRowHeight}
      inset={graphInset}
      laneWidth={graphLaneWidth}
    >
      {repository !== undefined && (
        <RepositoryDot row={row} repository={repository} fill={fill} />
      )}
    </GraphLanes>
  );
}

function RepositoryDot({
  row,
  repository,
  fill,
}: {
  row: GraphRow;
  repository: string;
  fill: string;
}) {
  const source = viewRef<SVGCircleElement>(null);
  const popup = viewRef<HTMLSpanElement>(null);
  const timer = viewRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = viewRef<AbortController | null>(null);
  const [revealed, setRevealed] = viewState<{
    row: GraphRow;
    repository: string;
  } | null>(null);
  const id = uniqueId();
  const open = revealed?.row === row && revealed.repository === repository;
  const cancel = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    pending.current?.abort();
    pending.current = null;
  };
  const close = () => {
    cancel();
    setRevealed(null);
  };
  observe(() => cancel, [row, repository]);

  afterLayout(() => {
    const circle = source.current;
    const panel = popup.current;
    if (!open || !circle || !panel) return;
    const place = () => {
      const bounds = circle.getBoundingClientRect();
      const margin = readMetric("--space-8", panel);
      const inset = readMetric("--space-16", panel);
      const centerX = bounds.left + bounds.width / 2;
      const centerY = bounds.top + bounds.height / 2;
      panel.style.maxWidth = Math.max(1, innerWidth - 2 * margin) + "px";
      const rightRoom = innerWidth - margin - centerX + inset;
      const leftRoom = centerX + inset - margin;
      const right =
        panel.getBoundingClientRect().width <= rightRoom ||
        rightRoom >= leftRoom;
      panel.dataset.side = right ? "right" : "left";
      panel.style.maxWidth = Math.max(1, right ? rightRoom : leftRoom) + "px";
      const { width, height } = panel.getBoundingClientRect();
      const left = right ? centerX - inset : centerX + inset - width;
      panel.style.left =
        Math.max(margin, Math.min(innerWidth - width - margin, left)) + "px";
      panel.style.top =
        Math.max(
          margin,
          Math.min(innerHeight - height - margin, centerY - height / 2),
        ) + "px";
    };
    panel.showPopover?.();
    place();
    const visibility = new MutationObserver(() => {
      if (!circle.isConnected || circle.closest("[hidden],dialog:not([open])"))
        close();
    });
    for (
      let ancestor = circle.parentElement;
      ancestor;
      ancestor = ancestor.parentElement
    )
      visibility.observe(ancestor, {
        childList: true,
        attributes: true,
        attributeFilter: ["hidden", "open"],
      });
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("keydown", escape);
    window.addEventListener("blur", close);
    return () => {
      visibility.disconnect();
      panel.hidePopover?.();
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("keydown", escape);
      window.removeEventListener("blur", close);
    };
  }, [open]);

  return (
    <>
      <circle
        ref={source}
        className="graph-commit-dot"
        data-repository={repository}
        aria-describedby={open ? id : undefined}
        cx={graphX(row.lane)}
        cy={commitRowHeight / 2}
        r={4}
        fill={fill}
        onPointerEnter={() => {
          cancel();
          const controller = new AbortController();
          pending.current = controller;
          const options = { capture: true, signal: controller.signal };
          for (const type of ["scroll", "resize", "blur", "pointerdown"])
            window.addEventListener(type, cancel, options);
          window.addEventListener(
            "keydown",
            (event) => {
              if (event.key === "Escape") cancel();
            },
            options,
          );
          timer.current = setTimeout(() => {
            cancel();
            if (
              source.current?.isConnected &&
              !source.current.closest("[hidden],dialog:not([open])")
            )
              setRevealed({ row, repository });
          }, 700);
        }}
        onPointerLeave={(event) => {
          if (!(
            event.relatedTarget instanceof Node &&
            popup.current?.contains(event.relatedTarget)
          ))
            close();
        }}
      />
      {open &&
        portal(
          <span
            id={id}
            ref={popup}
            popover="manual"
            role="tooltip"
            className="versit-tooltip graph-repository-reveal"
            style={{ display: "block", color: fill }}
            onPointerLeave={(event) => {
              if (event.relatedTarget !== source.current) close();
            }}
            onClick={(event) => {
              // This popover is outside the scroll viewport. Forward the
              // original modifiers to the row that owns the graph point.
              source.current?.dispatchEvent(
                new MouseEvent("click", {
                  bubbles: true,
                  ctrlKey: event.ctrlKey,
                  shiftKey: event.shiftKey,
                  metaKey: event.metaKey,
                  altKey: event.altKey,
                }),
              );
              close();
            }}
          >
            <span className="hint-panel">
              <span className="graph-repository-dot" aria-hidden="true" />
              <span className="hint-text">{repository}</span>
            </span>
          </span>,
          document.body,
        )}
    </>
  );
}
