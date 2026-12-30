import { Columns3, Eye, EyeOff } from "lucide-react";
import { LogVisibilityMenu } from "./LogVisibilityMenu";
import "./log-view.css";

export type LogColumn = "Commit message" | "Revision" | "Author" | "Date";

type Props = {
  columns: readonly LogColumn[];
  visible: readonly LogColumn[];
  onToggle: (column: LogColumn) => void;
};

export function LogView({ columns, visible, onToggle }: Props) {
  const count = columns.filter((column) => visible.includes(column)).length;
  return (
    <LogVisibilityMenu
      variant="columns"
      label="View"
      menuLabel="Log columns"
      icon={Columns3}
    >
      {columns.map((column) => {
        const checked = visible.includes(column);
        const last = checked && count <= 1;
        const Icon = checked ? Eye : EyeOff;
        return (
          <button
            key={column}
            type="button"
            className="menu-row"
            role="menuitemcheckbox"
            tabIndex={-1}
            aria-checked={checked}
            aria-disabled={last}
            aria-description={
              last ? "Keep at least one column visible" : undefined
            }
            onClick={() => {
              if (!last) onToggle(column);
            }}
          >
            <Icon size={16} aria-hidden="true" />
            <span className="menu-text">{column}</span>
          </button>
        );
      })}
    </LogVisibilityMenu>
  );
}
