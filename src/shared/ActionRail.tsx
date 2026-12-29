import type { ReactNode } from "react";
import "./action-rail.css";

type Props = {
  className: string;
  label: string;
  group?: boolean;
  children: ReactNode;
};

// Nested islands belong to the same navigation landmark.
export function ActionRail({ className, label, group, children }: Props) {
  const Tag = group ? "div" : "nav";
  return (
    <Tag
      className={"action-rail " + className}
      data-hint-bar="rail"
      role={group ? "group" : undefined}
      aria-label={label}
    >
      {children}
    </Tag>
  );
}
