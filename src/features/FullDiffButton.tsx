import { FileText, FileDiff } from "lucide-react";
import { HeaderAction } from "../shared/HeaderActionLayout";
import { Tooltip } from "../shared/Tooltip";

export function FullDiffButton({
  full,
  onChange,
  header = false,
}: {
  full: boolean;
  header?: boolean;
  onChange: (full: boolean) => void;
}) {
  const Icon = full ? FileDiff : FileText;
  const hint = full
    ? "Collapse unchanged lines and show changed sections only"
    : "Show the entire file with unchanged lines, additions and deletions";
  const action = {
    "aria-label": "Show Full File",
    "aria-pressed": full,
    onClick: () => onChange(!full),
  };
  return header ? (
    <HeaderAction {...action} label="Full file" hint={hint}>
      <Icon size={16} />
    </HeaderAction>
  ) : (
    <Tooltip label={hint}>
      <button {...action}>
        <Icon size={16} />
      </button>
    </Tooltip>
  );
}
