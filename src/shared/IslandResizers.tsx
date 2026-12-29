import { useLayoutEffect, useRef, useState } from "react";
import "./island-resizers.css";

type Boundary = {
  axis: "columns" | "rows";
  index: number;
  value: number;
  offset: number;
};
const tracks = (value: string) => value.split(/\s+/).map(Number.parseFloat);

/** Place directly inside a grid of islands. Handles occupy only its gaps. */
export function IslandResizers() {
  const marker = useRef<HTMLDivElement>(null);
  const pointer = useRef({ x: 0, y: 0 });
  const [revision, setRevision] = useState(0);
  const [boundaries, setBoundaries] = useState<Boundary[]>([]);
  useLayoutEffect(() => {
    const grid = marker.current?.parentElement;
    if (!grid) return;
    let layout = getComputedStyle(grid).getPropertyValue("--island-layout");
    const measure = () => {
      const css = getComputedStyle(grid);
      // A breakpoint can change the number of grid tracks and their axis.
      // An inline template from the old layout would override that change.
      const current = css.getPropertyValue("--island-layout");
      if (current !== layout) {
        grid.style.gridTemplateColumns = "";
        grid.style.gridTemplateRows = "";
        layout = current;
      }
      const next: Boundary[] = [];
      for (const axis of ["columns", "rows"] as const) {
        const sizes = tracks(
          axis === "columns" ? css.gridTemplateColumns : css.gridTemplateRows,
        );
        const gap =
          Number.parseFloat(axis === "columns" ? css.columnGap : css.rowGap) ||
          0;
        let offset =
          Number.parseFloat(
            axis === "columns" ? css.paddingLeft : css.paddingTop,
          ) || 0;
        sizes.slice(0, -1).forEach((size, index) => {
          offset += size;
          if (size >= 80 && sizes[index + 1] >= 80)
            next.push({
              axis,
              index,
              offset: offset + gap / 2,
              value: Math.round((size / (size + sizes[index + 1])) * 100),
            });
          offset += gap;
        });
      }
      setBoundaries(next);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(grid);
    return () => observer.disconnect();
  }, [revision]);
  function resize(boundary: Boundary, delta: number) {
    const grid = marker.current?.parentElement;
    if (!grid) return;
    const property =
      boundary.axis === "columns" ? "gridTemplateColumns" : "gridTemplateRows";
    const sizes = tracks(getComputedStyle(grid)[property]);
    const { index } = boundary;
    if (!Number.isFinite(sizes[index + 1])) return;
    const movement = Math.max(
      80 - sizes[index],
      Math.min(sizes[index + 1] - 80, delta),
    );
    sizes[index] += movement;
    sizes[index + 1] -= movement;
    grid.style[property] = sizes
      .map((size) => `minmax(80px, ${size}fr)`)
      .join(" ");
    // ResizeObserver does not fire when only the tracks change.
    setBoundaries((previous) =>
      previous.map((entry) =>
        entry.axis === boundary.axis && entry.index === index
          ? {
              ...entry,
              offset: entry.offset + movement,
              value: Math.round(
                (sizes[index] / (sizes[index] + sizes[index + 1])) * 100,
              ),
            }
          : entry,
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
          aria-valuemin={0}
          aria-valuemax={100}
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
              grid.style.gridTemplateColumns = "";
              grid.style.gridTemplateRows = "";
              setRevision((value) => value + 1);
            }
          }}
          onKeyDown={(event) => {
            const negative =
              boundary.axis === "columns" ? "ArrowLeft" : "ArrowUp";
            const positive =
              boundary.axis === "columns" ? "ArrowRight" : "ArrowDown";
            if (event.key === negative || event.key === positive) {
              event.preventDefault();
              resize(boundary, event.key === negative ? -20 : 20);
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
