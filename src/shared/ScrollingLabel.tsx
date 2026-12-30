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
  const [active, setActive] = useState(false);
  useLayoutEffect(() => {
    const clip = viewport.current!;
    const owner = clip.parentElement!;
    setActive(owner.matches(":hover, :focus-visible"));
    const enter = () => setActive(true);
    const leave = () => setActive(owner.matches(":focus-visible"));
    const focus = () => setActive(owner.matches(":hover, :focus-visible"));
    owner.addEventListener("pointerenter", enter);
    owner.addEventListener("pointerleave", leave);
    owner.addEventListener("focusin", focus);
    owner.addEventListener("focusout", leave);
    return () => {
      owner.removeEventListener("pointerenter", enter);
      owner.removeEventListener("pointerleave", leave);
      owner.removeEventListener("focusin", focus);
      owner.removeEventListener("focusout", leave);
    };
  }, []);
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
      clip.style.setProperty("--scroll-clip-width", `${clip.clientWidth}px`);
      const next = Math.max(0, width - clip.clientWidth);
      setTravel(next);
      updateEdges(clip, next);
    }
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(clip);
    observer.observe(track);
    return () => observer.disconnect();
  }, [children]);
  const duration = Math.max(3, travel / 46 + 1);
  const drawEdges =
    active &&
    travel > 1 &&
    !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  return (
    <span
      className="scroll-viewport"
      ref={viewport}
      data-overflow={travel > 1}
      data-active={active && travel > 1}
      onScroll={(event) => updateEdges(event.currentTarget, travel)}
      style={
        {
          "--scroll-travel": `${-travel}px`,
          "--scroll-duration": `${duration}s`,
          "--scroll-pause": `${50 / duration}%`,
        } as CSSProperties
      }
    >
      <span className="scroll-main">
        <span className="scroll-track" ref={line}>
          {children}
        </span>
      </span>
      {drawEdges &&
        (["left", "right"] as const).map((side) => (
          <span
            className={"scroll-edge scroll-edge-" + side}
            aria-hidden="true"
            inert
            key={side}
          >
            <span className="scroll-edge-squeeze">
              <span className="scroll-track scroll-edge-track">{children}</span>
            </span>
          </span>
        ))}
    </span>
  );
}

function updateEdges(clip: HTMLSpanElement, travel: number) {
  clip.style.setProperty("--scroll-edge-offset", `${clip.scrollLeft}px`);
  clip.style.setProperty("--scroll-edge-left", clip.scrollLeft > 1 ? "1" : "0");
  clip.style.setProperty(
    "--scroll-edge-right",
    travel - clip.scrollLeft > 1 ? "1" : "0",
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
