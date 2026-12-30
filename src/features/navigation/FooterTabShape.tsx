import { uniqueId } from "@ui/bindings";
import type { Dock } from "./tabDock";

import { roundedDivider } from "../../shared/roundedDivider";
import { readRadius } from "../../theme/metrics";

export function FooterTabShape({
  dock,
  index,
  selected,
  last,
}: {
  dock: Dock;
  index: number;
  selected: number;
  last: boolean;
}) {
  const gradient = uniqueId();
  const radius = Math.min(readRadius("medium"), 41.5 / 2);
  const left = roundedDivider(0, 41.5, radius, index <= selected ? 1 : -1);
  const right = roundedDivider(220, 41.5, radius, index < selected ? 1 : -1);
  const l = dock.left === null ? null : dock.left + 0.5;
  const r = dock.right === null ? null : dock.right - 0.5;
  const side =
    l !== null
      ? `M${l} 0 V${41.5 - radius} A${radius} ${radius} 0 0 0 ${l + radius} 41.5`
      : index || index === selected
        ? `M${left.start} 0 ${left.down}`
        : "M0 0 V41.5";
  const end =
    r !== null
      ? index !== selected
        ? `H${r + 0.5} V0`
        : `H${r - radius} A${radius} ${radius} 0 0 0 ${r} ${41.5 - radius} V0`
      : `H${right.end} ${right.up}`;
  const outline = `${side} ${end}`;
  const divider = [
    index && index - 1 !== selected ? side : "",
    last && r === null ? `M${right.start} 0 ${right.down}` : "",
  ]
    .join(" ")
    .trim();
  return (
    <svg
      className="footer-tab-shape"
      aria-hidden="true"
      // Only the active outline needs half a pixel for its stroke.
      // An idle fill must cover the entire strip when dragged over it.
      viewBox={index === selected ? "0 0 220 42" : "0 0 220 41.5"}
      preserveAspectRatio="none"
    >
      <path className="footer-tab-fill" d={outline + " Z"} />
      {index === selected ? (
        <path
          className="footer-tab-outline"
          d={outline}
          fill="none"
          stroke="var(--tab-line)"
        />
      ) : (
        divider && (
          <>
            <defs>
              <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="100%">
                {selected < 0 && (
                  <stop offset="0" stopColor="var(--frame)" stopOpacity="0" />
                )}
                <stop
                  offset={selected < 0 ? 0.5 : 0}
                  stopColor="var(--frame)"
                />
                <stop offset="1" stopColor="var(--frame)" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path
              className="footer-tab-divider"
              d={divider}
              fill="none"
              stroke={`url(#${gradient})`}
            />
          </>
        )
      )}
    </svg>
  );
}
