export type Dock = { left: number | null; right: number | null };
export const undocked: Dock = { left: null, right: null };

// Rounded shoulders extend 10px beyond the vertical seam. Allow another
// 10px for the workspace corner before joining the frame.
export function tabDock(frame: DOMRect, tab: DOMRect): Dock {
  if (
    !tab.width ||
    !frame.width ||
    tab.right <= frame.left ||
    tab.left >= frame.right
  )
    return undocked;
  return {
    left: tab.left - frame.left <= 20 ? frame.left - tab.left : null,
    right: frame.right - tab.right <= 20 ? frame.right - tab.left : null,
  };
}
