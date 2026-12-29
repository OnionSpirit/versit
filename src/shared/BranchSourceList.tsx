import { Clock, Star, Monitor, Cloud } from "lucide-react";
import {
  useId,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { roundedDivider } from "./roundedDivider";
import type { Branch } from "../ipc/history";
import "./menu.css";

const kinds = ["recent", "favorites", "local", "remote"] as const;
type Kind = (typeof kinds)[number];
const icons = [Clock, Star, Monitor, Cloud];
export function BranchSourceList({
  branches,
  query,
  renderBranch,
  saved,
  prefer = "local",
}: {
  branches: Branch[];
  query: string;
  prefer?: Kind;
  saved?: { recent: Branch[]; favorites: Branch[] };
  renderBranch: (branch: Branch) => ReactNode;
}) {
  const [selection, setSelection] = useState<{ query: string; kind: Kind }>({
    query,
    kind: prefer,
  });
  const groups = {
    local: branches.filter((branch) => branch.kind === "local"),
    remote: branches.filter((branch) => branch.kind === "remote"),
    recent: saved?.recent ?? [],
    favorites: saved?.favorites ?? [],
  };
  const preferred = selection.query === query ? selection.kind : prefer;
  const active = groups[preferred].length
    ? preferred
    : (kinds.find((kind) => groups[kind].length) ?? preferred);
  return (
    <div className="branch-source-list" data-source={active}>
      <BranchSourceSwitch
        active={active}
        groups={groups}
        select={(kind) => setSelection({ query, kind })}
      />
      <div className="branch-source-results">
        {groups[active].length ? (
          groups[active].map(renderBranch)
        ) : (
          <p className="branch-source-empty">No branches</p>
        )}
      </div>
    </div>
  );
}

// Animate only the switch. Its painted seams and hit areas share each frame.
function BranchSourceSwitch({
  active,
  groups,
  select,
}: {
  active: Kind;
  groups: Record<Kind, Branch[]>;
  select: (kind: Kind) => void;
}) {
  const id = useId().replaceAll(":", "");

  const pill = useRef<HTMLDivElement>(null);
  const [geometry, setGeometry] = useState({
    width: 224,
    height: 32,
    radius: 10,
  });
  useLayoutEffect(() => {
    const node = pill.current;
    if (!node) return;
    const measure = () => {
      const next = {
        width: node.clientWidth || 224,
        height: node.clientHeight || 32,
        radius:
          parseFloat(
            getComputedStyle(node).getPropertyValue("--radius-medium"),
          ) || 10,
      };
      setGeometry((current) =>
        current.width === next.width &&
        current.height === next.height &&
        current.radius === next.radius
          ? current
          : next,
      );
    };
    measure();
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(measure);
    observer?.observe(node);
    return () => observer?.disconnect();
  }, []);
  const [hovered, setHovered] = useState<Kind | null>(null);
  const [revealed, setRevealed] = useState<Kind | null>(null);
  useEffect(() => {
    if (!hovered) return;
    const timer = setTimeout(() => setRevealed(hovered), 700);
    return () => clearTimeout(timer);
  }, [hovered]);
  const { width, height } = geometry;
  const radius = Math.min(geometry.radius, height / 2);
  const progress = useExpansion(revealed);
  // Reserve room for the longest caption and keep the three other icons clear of the seams.
  const extra = Math.min(108 - width / 4, 3 * (width / 4 - 27));
  const share = progress.reduce((a, b) => a + b, 0) / 3;
  const stops = [0];
  for (const [i, t] of progress.entries())
    stops.push(stops[i] + width / 4 + extra * ((4 * t) / 3 - share));
  const activeIndex = kinds.indexOf(active);
  const dividers = [1, 2, 3].map((boundary) => {
    const edge = roundedDivider(
      stops[boundary],
      height,
      radius,
      boundary <= activeIndex ? 1 : -1,
    );
    return {
      forward: `M${edge.start} 0 ${edge.down}`,
      reverse: `L${edge.end} ${height} ${edge.up}`,
    };
  });
  // Each pair of adjacent segments uses the same rounded vertical boundary.
  const shapes = kinds.map((_, i) => {
    const right =
      i < 3
        ? dividers[i].forward
        : `M${width - radius} 0 Q${width} 0 ${width} ${radius} V${height - radius} Q${width} ${height} ${width - radius} ${height}`;
    const left = i
      ? dividers[i - 1].reverse
      : `L${radius} ${height} Q0 ${height} 0 ${height - radius} V${radius} Q0 0 ${radius} 0`;
    return right + left + " Z";
  });
  return (
    <div
      ref={pill}
      className="branch-source-pill"
      role="group"
      aria-label="Branch source"
    >
      <svg
        className="branch-source-shapes"
        aria-hidden="true"
        focusable="false"
      >
        <defs>
          {kinds.map((kind, i) => (
            <clipPath
              key={kind}
              id={id + kind}
              clipPathUnits="objectBoundingBox"
            >
              <path
                d={shapes[i]}
                transform={`scale(${1 / width} ${1 / height})`}
              />
            </clipPath>
          ))}
        </defs>
      </svg>
      <svg
        className="branch-source-divider"
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        aria-hidden="true"
        focusable="false"
      >
        {/* Align the stroke ends with the center of the outer one-pixel line.
            The clip paths above still cover the entire button height. */}
        <g transform={`translate(0 0.5) scale(1 ${(height - 1) / height})`}>
          {dividers.map((path, i) => (
            <path key={i} d={path.forward} />
          ))}
        </g>
        <rect
          x="0.5"
          y="0.5"
          width={width - 1}
          height={height - 1}
          rx={radius}
        />
      </svg>
      {kinds.map((kind, index) => {
        const Icon = icons[index];
        const label = kind[0].toUpperCase() + kind.slice(1);
        return (
          <button
            key={kind}
            type="button"
            data-source={kind}
            aria-label={label}
            data-revealed={revealed === kind || undefined}
            onFocus={(event) => {
              if (event.currentTarget.matches(":focus-visible") && !hovered)
                setRevealed(kind);
            }}
            onBlur={() => {
              if (!hovered) setRevealed(null);
            }}
            onPointerEnter={() => {
              setRevealed(null);
              setHovered(kind);
            }}
            onPointerLeave={() => {
              setHovered(null);
              setRevealed(null);
            }}
            style={{ clipPath: `url(#${id + kind})` }}
            aria-pressed={active === kind && groups[kind].length > 0}
            disabled={!groups[kind].length}
            onClick={() => select(kind)}
          >
            <span
              style={{
                left: stops[index],
                width: stops[index + 1] - stops[index],
              }}
            >
              <Icon size={16} aria-hidden="true" />
              <span
                aria-hidden="true"
                className="branch-source-caption"
                style={{ width: progress[index] * (label.length * 7.3 + 6) }}
              >
                {label}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

function useExpansion(revealed: Kind | null) {
  const [progress, setProgress] = useState(() => kinds.map(() => 0));
  const current = useRef(progress);
  useLayoutEffect(() => {
    const from = current.current;
    const to = kinds.map((kind) => Number(kind === revealed));
    if (from.every((n, i) => n === to[i])) return;
    function update(values: number[]) {
      current.current = values;
      setProgress(values);
    }
    if (
      !window.requestAnimationFrame ||
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ) {
      update(to);
      return;
    }
    const start = performance.now();
    let frame = requestAnimationFrame(tick);
    function tick(now: number) {
      const t = Math.max(0, Math.min(1, (now - start) / 160));
      update(to.map((target, i) => target + (from[i] - target) * (1 - t) ** 3));
      if (t < 1) frame = requestAnimationFrame(tick);
    }
    return () => cancelAnimationFrame(frame);
  }, [revealed]);
  return progress;
}
