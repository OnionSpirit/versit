import { readMetric } from "../theme/metrics";

export type Point = { x: number; y: number };
export type Rect = { left: number; right: number; top: number; bottom: number };
export const containsPoint = (point: Point, rect: Rect) =>
  point.x >= rect.left &&
  point.x <= rect.right &&
  point.y >= rect.top &&
  point.y <= rect.bottom;
export function submenuPlacement(
  source: Rect,
  menu: Rect,
  width: number,
  height: number,
) {
  const menuWidth = menu.right - menu.left;
  const menuHeight = menu.bottom - menu.top;
  const gap = readMetric("--space-6");
  const margin = readMetric("--space-8");
  const right = source.right + gap;
  const left = source.left - menuWidth - gap;
  const x = right + menuWidth <= width - margin ? right : left;
  const y =
    source.top + menuHeight <= height - margin
      ? source.top
      : source.bottom - menuHeight;
  return {
    left: Math.max(margin, Math.min(x, width - menuWidth - margin)),
    top: Math.max(margin, Math.min(y, height - menuHeight - margin)),
  };
}
export function inSubmenuRegion(
  point: Point,
  source: Rect,
  menu: Rect,
  rowHeight = readMetric("--menu-item-height"),
) {
  const padding = rowHeight;
  if (
    containsPoint(point, source) ||
    containsPoint(point, {
      left: menu.left - padding,
      right: menu.right + padding,
      top: menu.top - padding,
      bottom: menu.bottom + padding,
    })
  )
    return true;
  const right =
    menu.left >= source.right ||
    menu.left + menu.right > source.left + source.right;
  const down = menu.bottom > source.bottom;
  const a = {
    x: right ? source.left : source.right,
    y: down ? source.bottom : source.top,
  };
  const b = { x: right ? menu.left : menu.right, y: a.y };
  const c = { x: b.x, y: down ? menu.bottom : menu.top };
  const cross = (first: Point, second: Point, third: Point) =>
    (second.x - first.x) * (third.y - first.y) -
    (second.y - first.y) * (third.x - first.x);
  const signs = [cross(a, b, point), cross(b, c, point), cross(c, a, point)];
  return (
    cross(a, b, c) !== 0 &&
    (signs.every((value) => value >= 0) || signs.every((value) => value <= 0))
  );
}
