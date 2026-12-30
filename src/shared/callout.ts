import { readMetric } from "../theme/metrics";
import "./callout.css";

// Keep the pointer inside the rounded edge after clamping the text box.
export function placeCallout(source: HTMLElement, popup: HTMLElement) {
  const target = source.getBoundingClientRect();
  const margin = readMetric("--space-12", popup);
  const gap = margin;
  const tipInset = readMetric("--space-20", popup);
  popup.style.maxWidth = Math.max(1, innerWidth - margin * 2) + "px";
  popup.style.maxHeight = Math.max(1, innerHeight - margin * 2) + "px";
  const { width, height } = popup.getBoundingClientRect();
  const centerX = target.left + target.width / 2;
  const centerY = target.top + target.height / 2;
  const candidates = [
    { side: "bottom", x: centerX - width / 2, y: target.bottom + gap },
    { side: "top", x: centerX - width / 2, y: target.top - height - gap },
    { side: "right", x: target.right + gap, y: centerY - height / 2 },
    { side: "left", x: target.left - width - gap, y: centerY - height / 2 },
  ];
  const clamp = (n: number, size: number, extent: number) =>
    Math.max(margin, Math.min(n, Math.max(margin, extent - size - margin)));
  let best = Infinity;
  for (const candidate of candidates) {
    const left = clamp(candidate.x, width, innerWidth);
    const top = clamp(candidate.y, height, innerHeight);
    const overlap =
      Math.max(
        0,
        Math.min(left + width, target.right) - Math.max(left, target.left),
      ) *
      Math.max(
        0,
        Math.min(top + height, target.bottom) - Math.max(top, target.top),
      );
    const score =
      overlap * 1000 +
      Math.abs(left - candidate.x) +
      Math.abs(top - candidate.y);
    if (score >= best) continue;
    best = score;
    popup.dataset.side = candidate.side;
    popup.style.left = left + "px";
    popup.style.top = top + "px";
    const inset = Math.min(tipInset, width / 2);
    const insetY = Math.min(tipInset, height / 2);
    popup.style.setProperty(
      "--callout-x",
      Math.max(inset, Math.min(width - inset, centerX - left)) + "px",
    );
    popup.style.setProperty(
      "--callout-y",
      Math.max(insetY, Math.min(height - insetY, centerY - top)) + "px",
    );
    if (!score) break;
  }
}
