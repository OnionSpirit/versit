import {
  ArrowUpRight,
  ArrowDownLeft,
  RefreshCw,
  Download,
  GitCommitHorizontal,
} from "@ui/icons";
export const operationButtons = [
  ["push", ArrowUpRight],
  ["update", RefreshCw],
  ["commit", GitCommitHorizontal],
  ["fetch", Download],
  ["pull", ArrowDownLeft],
] as const;
