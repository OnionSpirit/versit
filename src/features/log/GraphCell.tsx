import type { GraphRow } from "./graph";
const colors = ["--blue", "--mauve", "--green", "--peach", "--teal", "--red"];
export function GraphCell({
  row,
  lanes,
  color = (lane) => "var(" + colors[lane % colors.length] + ")",
}: {
  row: GraphRow;
  lanes: number;
  color?: (lane: number) => string;
}) {
  return (
    <svg width={Math.min(420, lanes * 16 + 14)} height={34} aria-hidden="true">
      {row.edges.map((edge, j) => (
        <path
          key={j}
          d={
            "M " +
            (edge.from * 16 + 10) +
            " 17 L " +
            (edge.to * 16 + 10) +
            " 34"
          }
          stroke={color(edge.from)}
          strokeDasharray={edge.boundary ? "2 3" : undefined}
          fill="none"
        />
      ))}
      {row.before.map(
        (_, j) =>
          !(row.introduced && j === row.lane) && (
            <path
              key={"b" + j}
              d={"M " + (j * 16 + 10) + " 0 L " + (j * 16 + 10) + " 17"}
              stroke={color(j)}
            />
          ),
      )}
      <circle cx={row.lane * 16 + 10} cy={17} r={4} fill={color(row.lane)} />
    </svg>
  );
}
