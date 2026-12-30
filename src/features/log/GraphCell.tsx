import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { commitRowHeight, readMetric } from "../../theme/metrics";
import type { GraphRow } from "./graph";
import { graphWidth, graphX } from "./graphMetrics";
import "./graph-cell.css";
const colors = ["--blue", "--mauve", "--green", "--peach", "--teal", "--red"];
// Both ends meet the vertical lanes tangentially, even across row boundaries.
function edgePath(from: number, to: number) {
  const x = graphX(from);
  const end = graphX(to);
  const middle = commitRowHeight / 2;
  const control = middle * 1.5;
  return from === to
    ? `M ${x} ${middle} V ${commitRowHeight}`
    : `M ${x} ${middle} C ${x} ${control} ${end} ${control} ${end} ${commitRowHeight}`;
}

export function GraphCell({
  row,
  lanes,
  repository,
  fixedSpacing = false,
  color = (lane) => "var(" + colors[lane % colors.length] + ")",
}: {
  row: GraphRow;
  lanes: number;
  repository?: string;
  fixedSpacing?: boolean;
  color?: (lane: number) => string;
}) {
  return (
    <svg
      width={
        fixedSpacing ? graphWidth(lanes) : Math.min(420, graphWidth(lanes))
      }
      height={commitRowHeight}
      viewBox={`0 0 ${graphWidth(lanes)} ${commitRowHeight}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {row.edges.map((edge, j) => (
        <path
          key={j}
          d={edgePath(edge.from, edge.to)}
          stroke={color(edge.from)}
          strokeDasharray={edge.boundary ? "2 3" : undefined}
          fill="none"
        />
      ))}
      {row.before.map(
        (_, j) =>
          !(row.introduced && j === row.lane) && (
            <path
              key={"b" + j}
              d={`M ${graphX(j)} 0 L ${graphX(j)} ${commitRowHeight / 2}`}
              stroke={color(j)}
            />
          ),
      )}
      {repository === undefined ? (
        <circle
          cx={graphX(row.lane)}
          cy={commitRowHeight / 2}
          r={4}
          fill={color(row.lane)}
        />
      ) : (
        <RepositoryDot
          row={row}
          repository={repository}
          fill={color(row.lane)}
        />
      )}
    </svg>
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
  const source = useRef<SVGCircleElement>(null);
  const popup = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<AbortController | null>(null);
  const [revealed, setRevealed] = useState<{
    row: GraphRow;
    repository: string;
  } | null>(null);
  const id = useId();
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
  useEffect(() => cancel, [row, repository]);

  useLayoutEffect(() => {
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
        createPortal(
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
            onClick={close}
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
