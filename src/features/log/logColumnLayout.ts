import { derived, viewRef, viewState } from "@ui/bindings";
import type { LogColumn } from "./LogView";
import { graphWidth } from "./graphMetrics";

const columns = ["Commit message", "Revision", "Author", "Date"] as const;

export function useLogColumns() {
  const [order, setOrder] = viewState<readonly LogColumn[]>(columns);
  const [hidden, setHidden] = viewState<readonly LogColumn[]>(["Revision"]);
  const visible = derived(
    () => order.filter((name) => !hidden.includes(name)),
    [hidden, order],
  );
  // Timeline may remount on each filter change. Size follows a field across
  // moves, including after a temporarily hidden field is restored.
  const preference = viewRef(new Map<string, Map<LogColumn, number>>());
  function onToggle(column: LogColumn) {
    setHidden((previous) => {
      if (previous.includes(column))
        return previous.filter((name) => name !== column);
      if (previous.length + 1 >= columns.length) return previous;
      return [...previous, column];
    });
  }
  function reorder(source: LogColumn, target: LogColumn) {
    setOrder((previous) => {
      const from = previous.indexOf(source),
        to = previous.indexOf(target);
      if (from < 0 || to < 0 || from === to) return previous;
      const next = previous.slice();
      next.splice(from, 1);
      next.splice(to, 0, source);
      return next;
    });
  }
  return { columns, visible, onToggle, preference, reorder };
}
export type ColumnPreference = ReturnType<typeof useLogColumns>;

const preferred: Record<LogColumn, number> = {
  "Commit message": 148,
  Revision: 82,
  Author: 112,
  Date: 94,
};

export function logTracks(
  names: readonly LogColumn[],
  width: number,
  lanes: number,
  limits: number[],
  shares?: number[],
) {
  const graph = graphWidth(lanes);
  // Preserve the full heading, including its grab margins, even if the
  // combined minimum requires horizontal scrolling.
  const minimum = graph + limits.reduce((a, b) => a + b, 0);
  const extra = Math.max(0, width - minimum);
  const weights = names.map((name, i) =>
    Math.max(1, preferred[name] - limits[i]),
  );
  const wanted = weights.reduce((a, b) => a + b);
  const flexible = names.indexOf("Commit message");
  const widths = limits.map((min, index) => {
    if (shares) return min + extra * shares[index];
    if (extra <= wanted || flexible === -1)
      return min + (extra * weights[index]) / wanted;
    return min + weights[index] + (index === flexible ? extra - wanted : 0);
  });
  return { graph, widths, limits, minimum, extra };
}

export type Layout = ReturnType<typeof logTracks>;

export function moveColumn(layout: Layout, index: number, delta: number) {
  const { widths, limits, extra } = layout;
  if (!extra) return;
  const move = Math.max(
    limits[index] - widths[index],
    Math.min(delta, widths[index + 1] - limits[index + 1]),
  );
  const next = widths.slice();
  next[index] += move;
  next[index + 1] -= move;
  return next.map((value, i) => (value - limits[i]) / extra);
}
