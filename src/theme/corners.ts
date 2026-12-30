import { readRadius } from "./metrics";

// WebKitGTK versions without corner-shape can stretch the straight edges of
// an SVG independently of its corners. Never stretch a whole rounded box.
export function updateCorners() {
  if (
    typeof CSS === "undefined" ||
    CSS.supports("corner-shape", "superellipse(1.6)") ||
    !CSS.supports("border-image-slice", "10 fill")
  )
    return;
  const root = document.documentElement;
  const style = getComputedStyle(root);
  const color = (name: string) => style.getPropertyValue("--" + name).trim();
  const surface = color("base");
  const frame = color("frame");
  function image(radius: number, fill: string, stroke: string) {
    // Cubic Bézier corner with nearly flat tangents at each join.
    const n = 2 * radius + 4,
      a = radius,
      b = n - radius,
      c = radius * 0.24;
    const edge = n - 0.5;
    const top = `M0.5 ${a} C0.5 ${c} ${c} 0.5 ${a} 0.5 H${b} C${n - c} 0.5 ${edge} ${c} ${edge} ${a}`;
    const bottom = `V${b} C${edge} ${n - c} ${n - c} ${edge} ${b} ${edge} H${a} C${c} ${edge} 0.5 ${n - c} 0.5 ${b} Z`;
    const outline = top + " " + bottom;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${n}" height="${n}"><path fill="${fill}" stroke="${stroke}" d="${outline}"/></svg>`;
    return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${radius} fill / ${radius}px`;
  }
  const medium = readRadius("medium", root);
  if (!medium || !surface || !frame) return;
  root.style.setProperty("--tile-corners", image(medium, surface, frame));
  root.dataset.continuous = "";
}
