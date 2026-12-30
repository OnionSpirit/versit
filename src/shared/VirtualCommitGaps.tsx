import {
  afterLayout,
  viewState,
  type CSSProperties,
  type RefObject,
} from "@ui/bindings";
import { commitRowHeight as rowHeight } from "../theme/metrics";
import "./virtual-commit-gaps.css";

export function virtualCommitWindow(
  count: number,
  top: number,
  viewportHeight: number,
  overscan: number,
  minimum = 0,
) {
  const start = Math.min(
    count,
    Math.max(0, Math.floor(top / rowHeight) - overscan),
  );
  const end = Math.min(
    count,
    start +
      Math.max(minimum, Math.ceil(viewportHeight / rowHeight) + overscan * 2),
  );
  return { start, end };
}

export function useVirtualCommitWindow(
  list: RefObject<HTMLDivElement | null>,
  count: number,
  top: number,
  overscan: number,
  minimum = 0,
) {
  const [viewportHeight, setViewportHeight] = viewState(1000);
  afterLayout(() => {
    const element = list.current;
    if (!element) return;
    const measure = () => {
      if (element.clientHeight > 0) setViewportHeight(element.clientHeight);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [list, count]);
  return {
    ...virtualCommitWindow(count, top, viewportHeight, overscan, minimum),
    viewportHeight,
  };
}

// Native scrolling can expose a virtual gap before Leptos paints its rows.
// Keep the fallback in those gaps, so loaded rows remain fully readable.
export function VirtualCommitGaps({
  count,
  start,
  end,
  viewportHeight,
}: {
  count: number;
  start: number;
  end: number;
  viewportHeight: number;
}) {
  return (
    <>
      {[
        { position: "before", from: 0, to: start },
        { position: "after", from: end, to: count },
      ]
        .filter((gap) => gap.to > gap.from)
        .map((gap) => (
          <div
            key={gap.position}
            className="virtual-commit-gap"
            aria-hidden="true"
            data-gap={gap.position}
            style={
              {
                top: gap.from * rowHeight,
                height: (gap.to - gap.from) * rowHeight,
                "--virtual-viewport": viewportHeight + "px",
              } as CSSProperties
            }
          >
            <div className="virtual-commit-motion" />
          </div>
        ))}
    </>
  );
}
