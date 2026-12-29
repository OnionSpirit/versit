// Both sides follow the same vertical middle and rounded shoulders.
export function roundedDivider(
  x: number,
  height: number,
  radius: number,
  direction: number,
) {
  const r = Math.min(radius, height / 2);
  const start = x - r * direction;
  const end = x + r * direction;
  return {
    start,
    end,
    down: `Q${x} 0 ${x} ${r} V${height - r} Q${x} ${height} ${end} ${height}`,
    up: `Q${x} ${height} ${x} ${height - r} V${r} Q${x} 0 ${start} 0`,
  };
}
