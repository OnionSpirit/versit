import { commitRowHeight, readMetric } from "../../theme/metrics";

export const graphLaneWidth = commitRowHeight / 2;
export const graphInset = readMetric("--space-10");

export function graphX(lane: number) {
  return graphInset + lane * graphLaneWidth;
}

export function graphWidth(lanes: number) {
  return graphInset * 2 + Math.max(0, lanes - 1) * graphLaneWidth;
}
