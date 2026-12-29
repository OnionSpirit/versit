import {
  memo,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { RepositoryBranchBadge } from "./BranchLabel";
import "./scrolling-label.css";

export function ScrollingLabel({ children }: { children: ReactNode }) {
  const viewport = useRef<HTMLSpanElement>(null);
  const line = useRef<HTMLSpanElement>(null);
  const [travel, setTravel] = useState(0);
  useLayoutEffect(() => {
    const clip = viewport.current!;
    const track = line.current!;
    function measure() {
      // At rest each name clips independently. Include both hidden tails.
      let width = track.scrollWidth;
      for (const part of track.children) {
        if (part instanceof HTMLElement)
          width += part.scrollWidth - part.clientWidth;
      }
      setTravel(Math.max(0, width - clip.clientWidth));
    }
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(clip);
    observer.observe(track);
    return () => observer.disconnect();
  }, [children]);
  const duration = Math.max(3, travel / 46 + 1);
  return (
    <span
      className="scroll-viewport"
      ref={viewport}
      data-overflow={travel > 1}
      style={
        {
          "--scroll-travel": `${-travel}px`,
          "--scroll-duration": `${duration}s`,
          "--scroll-pause": `${50 / duration}%`,
        } as CSSProperties
      }
    >
      <span className="scroll-track" ref={line}>
        {children}
      </span>
    </span>
  );
}

export const RepositoryLabel = memo(function RepositoryLabel({
  name,
  branch,
  tab = false,
  strong = false,
}: {
  name: string;
  branch?: string | null;
  tab?: boolean;
  strong?: boolean;
}) {
  const Name = strong ? "strong" : "span";
  return (
    <ScrollingLabel>
      <Name className={tab ? "tab-title" : "menu-text"}>{name}</Name>
      {branch && <RepositoryBranchBadge branch={branch} tab={tab} />}
    </ScrollingLabel>
  );
});
