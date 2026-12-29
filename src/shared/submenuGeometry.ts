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
  const right = source.right + 6;
  const left = source.left - menuWidth - 6;
  const x = right + menuWidth <= width - 8 ? right : left;
  const y =
    source.top + menuHeight <= height - 8
      ? source.top
      : source.bottom - menuHeight;
  return {
    left: Math.max(8, Math.min(x, width - menuWidth - 8)),
    top: Math.max(8, Math.min(y, height - menuHeight - 8)),
  };
}
export function inSubmenuRegion(
  point: Point,
  source: Rect,
  menu: Rect,
  rowHeight = 40,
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
