import { Check, GitBranch } from "lucide-react";
import type { ReactNode } from "react";
import type { Branch } from "../ipc/history";
import "./branch-label.css";

export function RepositoryBranchIcon() {
  return (
    <GitBranch
      className="repository-branch-icon"
      size={16}
      aria-hidden="true"
    />
  );
}

export function RepositoryBranchBadge({
  branch,
  tab = false,
}: {
  branch: string;
  tab?: boolean;
}) {
  return (
    <>
      <RepositoryBranchIcon />
      <span className={tab ? "tab-branch ref-badge" : "ref-badge"}>
        {branch}
      </span>
    </>
  );
}

export function BranchLabel({
  branch,
  hint,
  children,
}: {
  branch: Branch;
  hint?: string;
  children?: ReactNode;
}) {
  const Icon = branch.current ? Check : GitBranch;
  return (
    <>
      <Icon aria-hidden="true" size={14} />
      <span className="menu-text branch-label" data-hint={hint}>
        {branch.name}
        {children}
      </span>
    </>
  );
}

// Native select popups accept text only. Keep the Git ref as the option value.
export function BranchOption({
  branch,
  value = branch.refName,
  prefix = "",
  suffix = "",
  disabled,
}: {
  branch: Branch;
  value?: string;
  prefix?: string;
  suffix?: string;
  disabled?: boolean;
}) {
  return (
    <option
      className="branch-option"
      value={value}
      disabled={disabled}
      aria-current={branch.current || undefined}
    >
      {(branch.current ? "✓ " : "") + prefix + branch.name + suffix}
    </option>
  );
}
