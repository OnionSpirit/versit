import { afterLayout, viewRef, viewState } from "@ui/bindings";
import "./island-resizers.css";

const axes = {
  columns: {
    track: "gridTemplateColumns",
    gap: "columnGap",
    inset: "paddingLeft",
    token: "--island-col-",
  },
  rows: {
    track: "gridTemplateRows",
    gap: "rowGap",
    inset: "paddingTop",
    token: "--island-row-",
  },
} as const;
type Axis = keyof typeof axes;
type Boundary = {
  axis: Axis;
  index: number;
  offset: number;
  value: number;
  min: number;
  max: number;
};

function readTracks(css: CSSStyleDeclaration, axis: Axis) {
  const { track, token } = axes[axis];
  const sizes = css[track].trim().split(/\s+/).map(Number.parseFloat);
  if (sizes.length < 2 || sizes.some((n) => !Number.isFinite(n) || n <= 0))
    return;
  const limits = sizes.map((_, i) =>
    Number.parseFloat(css.getPropertyValue(token + (i + 1))),
  );
  // Only grids with a minimum for every track opt in. Ignore toolbar rows.
  if (limits.some((n) => !Number.isFinite(n) || n <= 0)) return;
  return { sizes, limits };
}

function handles(
  css: CSSStyleDeclaration,
  axis: Axis,
  tracks = readTracks(css, axis),
): Boundary[] {
  if (!tracks) return [];
  const { sizes, limits } = tracks;
  const gap = Number.parseFloat(css[axes[axis].gap]) || 0;
  let offset = Number.parseFloat(css[axes[axis].inset]) || 0;
  return sizes.slice(0, -1).map((size, index) => {
    const total = size + sizes[index + 1];
    const percent = (pixels: number) => Math.round((pixels * 100) / total);
    const center = offset + size + gap / 2;
    offset += size + gap;
    return {
      axis,
      index,
      offset: center,
      value: percent(size),
      min: percent(limits[index]),
      max: percent(total - limits[index + 1]),
    };
  });
}

function reset(grid: HTMLElement) {
  grid.style.gridTemplateColumns = "";
  grid.style.gridTemplateRows = "";
}

/** Place directly inside a grid of islands. Handles occupy only its gaps. */
export function IslandResizers() {
  const marker = viewRef<HTMLDivElement>(null);
  const pointer = viewRef({ x: 0, y: 0 });
  const [boundaries, setBoundaries] = viewState<Boundary[]>([]);
  afterLayout(() => {
    const grid = marker.current?.parentElement;
    if (!grid) return;
    let layout = getComputedStyle(grid).getPropertyValue("--island-layout");
    const measure = () => {
      const css = getComputedStyle(grid);
      const current = css.getPropertyValue("--island-layout");
      if (current !== layout) {
        reset(grid);
        layout = current;
      }
      setBoundaries([...handles(css, "columns"), ...handles(css, "rows")]);
    };
    measure();
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(measure);
    observer?.observe(grid);
    // Diff can gain or lose its sidebar without changing the outer dimensions.
    const classes = new MutationObserver(measure);
    classes.observe(grid, { attributes: true, attributeFilter: ["class"] });
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      classes.disconnect();
      window.removeEventListener("resize", measure);
      // Sync reuses the same grid when switching operations.
      reset(grid);
    };
  }, []);

  function resize({ axis, index }: Boundary, delta: number) {
    const grid = marker.current?.parentElement;
    if (!grid) return;
    const css = getComputedStyle(grid);
    const tracks = readTracks(css, axis);
    if (!tracks || index + 1 >= tracks.sizes.length) return;
    const { sizes, limits } = tracks;
    const movement = Math.max(
      limits[index] - sizes[index],
      Math.min(sizes[index + 1] - limits[index + 1], delta),
    );
    if (!movement) return;
    sizes[index] += movement;
    sizes[index + 1] -= movement;
    const { track, token } = axes[axis];
    grid.style[track] = sizes
      .map((size, i) => `minmax(var(${token}${i + 1}), ${size}fr)`)
      .join(" ");
    // Grid track changes don't resize the grid itself. Both neighbouring
    // separators can acquire new ranges, even when only one of them moved.
    const next = handles(css, axis, tracks);
    setBoundaries((previous) =>
      previous.map((entry) =>
        entry.axis === axis ? next[entry.index] : entry,
      ),
    );
  }
  return (
    <div ref={marker} className="island-resizers">
      {boundaries.map((boundary) => (
        <div
          key={`${boundary.axis}-${boundary.index}`}
          role="separator"
          aria-label={`Resize islands ${boundary.index + 1} and ${boundary.index + 2}`}
          aria-orientation={
            boundary.axis === "columns" ? "vertical" : "horizontal"
          }
          aria-valuemin={boundary.min}
          aria-valuemax={boundary.max}
          aria-valuenow={boundary.value}
          tabIndex={0}
          className={`island-resizer ${boundary.axis}`}
          style={
            boundary.axis === "columns"
              ? { left: boundary.offset }
              : { top: boundary.offset }
          }
          onDoubleClick={() => {
            const grid = marker.current?.parentElement;
            if (grid) {
              reset(grid);
              const css = getComputedStyle(grid);
              setBoundaries([
                ...handles(css, "columns"),
                ...handles(css, "rows"),
              ]);
            }
          }}
          onKeyDown={(event) => {
            const negative =
              boundary.axis === "columns" ? "ArrowLeft" : "ArrowUp";
            const positive =
              boundary.axis === "columns" ? "ArrowRight" : "ArrowDown";
            const delta =
              event.key === "Home"
                ? -Infinity
                : event.key === "End"
                  ? Infinity
                  : event.key === negative
                    ? -20
                    : event.key === positive
                      ? 20
                      : 0;
            if (delta) {
              event.preventDefault();
              resize(boundary, delta);
            }
          }}
          onPointerDown={(event) => {
            if (event.button === 0) {
              event.preventDefault();
              pointer.current = { x: event.clientX, y: event.clientY };
              event.currentTarget.setPointerCapture(event.pointerId);
            }
          }}
          onPointerMove={(event) => {
            if (event.currentTarget.hasPointerCapture(event.pointerId))
              resize(
                boundary,
                boundary.axis === "columns"
                  ? event.clientX - pointer.current.x
                  : event.clientY - pointer.current.y,
              );
            pointer.current = { x: event.clientX, y: event.clientY };
          }}
          onPointerUp={(event) => {
            if (event.currentTarget.hasPointerCapture(event.pointerId))
              event.currentTarget.releasePointerCapture(event.pointerId);
          }}
        />
      ))}
    </div>
  );
}
