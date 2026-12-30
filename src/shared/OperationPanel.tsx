import { useLayoutEffect, useRef, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { repositoryName } from "../repositoryView";
import "./overlay.css";
import "./operation-panel.css";

// Local repository operations share the workspace and keep their form state
// while another tool is active. Confirmations remain separate modal dialogs.
export function OperationPanel({
  title,
  heading,
  className,
  visible,
  children,
  tools,
}: {
  title: string;
  heading: { icon: LucideIcon; label: string; path: string };
  className: string;
  visible: boolean;
  children: ReactNode;
  tools?: ReactNode;
}) {
  const ref = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (visible && !document.querySelector("dialog[open]"))
      ref.current?.focus({ preventScroll: true });
  }, [visible]);
  return (
    <section
      hidden={!visible}
      className={"operation-panel " + className}
      aria-label={title}
    >
      <header className="overlay-heading operation-heading attached-strip">
        <h2 ref={ref} tabIndex={-1}>
          <heading.icon size={19} aria-hidden="true" />
          {heading.label}
          <span data-hint={heading.path}>{repositoryName(heading.path)}</span>
        </h2>
        {tools}
      </header>
      {children}
    </section>
  );
}
