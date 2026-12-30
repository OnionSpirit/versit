import tokens from "./metrics.css?raw";

type Radius = "weak" | "medium" | "strong";
type Metric =
  | `--radius-${Radius}`
  | `--space-${number}`
  | "--commit-row-height"
  | "--menu-item-height"
  | "--list-visible-rows";

// SVG paths and floating UI need pixels even before styles are attached.
// Read their defaults from the same declarations used by the stylesheet.
const defaults = new Map(
  Array.from(
    tokens.matchAll(/(--[\w-]+):\s*([\d.]+)(?:px)?;/g),
    (match) => [match[1], Number(match[2])] as const,
  ),
);

export function readMetric(property: Metric, element?: Element | null): number {
  const node =
    element ??
    (typeof document === "undefined" ? null : document.documentElement);
  if (node) {
    const value = Number.parseFloat(
      getComputedStyle(node).getPropertyValue(property) ||
        getComputedStyle(node.ownerDocument.documentElement).getPropertyValue(
          property,
        ),
    );
    if (Number.isFinite(value) && value >= 0) return value;
  }
  return defaults.get(property) ?? 0;
}

export function readRadius(name: Radius, element?: Element | null): number {
  return readMetric(`--radius-${name}`, element);
}

// The virtual list, its SVG graph and CSS rows must use the same height.
export const commitRowHeight = readMetric("--commit-row-height");
