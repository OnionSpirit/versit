import { readRadius } from "../../theme/metrics";

export type Dock = { left: number | null; right: number | null };
export const undocked: Dock = { left: null, right: null };

// Allow one rounded shoulder and one workspace corner before joining the frame.
export function tabDock(frame: DOMRect, tab: DOMRect): Dock {
  if (
    !tab.width ||
    !frame.width ||
    tab.right <= frame.left ||
    tab.left >= frame.right
  )
    return undocked;
  const inset = readRadius("medium") * 2;
  return {
    left: tab.left - frame.left <= inset ? frame.left - tab.left : null,
    right: frame.right - tab.right <= inset ? frame.right - tab.left : null,
  };
}
