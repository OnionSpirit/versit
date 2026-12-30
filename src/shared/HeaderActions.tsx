import {
  Archive,
  ArrowLeftRight,
  FileDiff,
  Files,
  History,
} from "lucide-react";
import { HeaderAction } from "./HeaderActionLayout";

const actions = [
  ["changes", "Changes", Files],
  ["log", "Git Log", History],
  ["sync", "Sync", ArrowLeftRight],
  ["stash", "Stash", Archive],
  ["patch", "Patch", FileDiff],
] as const;
type Action = (typeof actions)[number][0];

export function HeaderActions({
  selected,
  onSelect,
}: {
  selected?: string;
  onSelect: (action: Action) => void;
}) {
  return (
    <>
      <span className="header-divider" aria-hidden="true" />
      {actions.map(([id, label, Icon]) => (
        <HeaderAction
          key={id}
          label={label}
          chevron={false}
          className={
            "common-action " +
            (id === "sync" ? "open-synchronization" : "header-" + id)
          }
          attached={selected === id}
          aria-pressed={selected === id}
          onClick={() => onSelect(id)}
        >
          <Icon size={18} />
        </HeaderAction>
      ))}
    </>
  );
}
