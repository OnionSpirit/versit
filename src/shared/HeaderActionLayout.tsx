import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
  type RefObject,
} from "react";
import { ChevronDown } from "lucide-react";
import "./header-actions.css";
const Labels = createContext<boolean | null>(null);
export function HeaderActionLayout({
  children,
  headerRef,
}: {
  children: ReactNode;
  headerRef?: RefObject<HTMLElement | null>;
}) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [expanded, setExpanded] = useState(false);
  useLayoutEffect(() => {
    const header = headerRef?.current ?? anchor.current?.closest("header");
    if (!header || typeof ResizeObserver === "undefined") return;
    let frame = 0,
      disposed = false;
    const update = () => {
      if (disposed) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const style = getComputedStyle(header),
          gap = parseFloat(style.columnGap) || 0;
        const visible = (node: Element) =>
          !(node as HTMLElement).hidden && !node.closest("[hidden]");
        const children = Array.from(header.children).filter(
          (node) =>
            node !== anchor.current &&
            visible(node) &&
            !node.matches("dialog, [popover]"),
        );
        const width = children.reduce((sum, node) => {
          const reserved = Number((node as HTMLElement).dataset.headerReserve);
          if (reserved) return sum + reserved;
          const buttons = node.matches("[data-header-action]")
            ? [node]
            : Array.from(node.querySelectorAll("[data-header-action]")).filter(
                visible,
              );
          // An open header tab extends into both gaps. Measure its reserved
          // space, including when using the hidden full-label copy.
          const overhang =
            parseFloat(
              getComputedStyle(node).getPropertyValue("--extra-inset"),
            ) || 0;
          return (
            sum +
            node.getBoundingClientRect().width -
            2 * overhang +
            buttons.reduce(
              (delta, button) =>
                delta +
                (button
                  .querySelector(".header-actions-measure")
                  ?.getBoundingClientRect().width ?? 0) -
                button.getBoundingClientRect().width,
              0,
            )
          );
        }, 0);
        const available =
          header.clientWidth -
          (parseFloat(style.paddingLeft) || 0) -
          (parseFloat(style.paddingRight) || 0);
        setExpanded(width + gap * (children.length - 1) <= available - 2);
      });
    };
    const observer = new ResizeObserver(update);
    const observe = () => {
      observer.disconnect();
      observer.observe(header);
      header
        .querySelectorAll(".header-actions-measure")
        .forEach((node) => observer.observe(node));
      for (const child of header.children) observer.observe(child);
      update();
    };
    const mutations = new MutationObserver((records) => {
      // Changes within a menu or hint do not affect the header's layout.
      if (
        records.some(
          ({ target }) =>
            target === header ||
            (target instanceof Element &&
              !target.closest(
                '[role="menu"], dialog, [data-header-action], .versit-tooltip',
              )),
        )
      )
        observe();
    });
    mutations.observe(header, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["hidden", "aria-label"],
    });
    observe();
    document.fonts?.ready.then(update);
    return () => {
      disposed = true;
      observer.disconnect();
      mutations.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [headerRef]);
  return (
    <Labels.Provider value={expanded}>
      {!headerRef && <span ref={anchor} hidden aria-hidden="true" />}
      {children}
    </Labels.Provider>
  );
}
export function HeaderAction({
  label,
  hint,
  attached,
  chevron = true,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string;
  hint?: string;
  attached?: boolean;
  chevron?: boolean;
  children: ReactNode;
}) {
  const expanded = useContext(Labels);
  if (expanded === null)
    return (
      <button
        {...props}
        aria-label={props["aria-label"] ?? label}
        data-hint={hint ?? label}
      >
        {children}
      </button>
    );
  return (
    <button
      {...props}
      data-header-action=""
      data-header-labels={expanded ? "visible" : "compact"}
      data-hint={expanded ? undefined : (hint ?? label)}
      aria-label={props["aria-label"] ?? label}
    >
      {children}
      <span className="header-action-label" hidden={!expanded}>
        {label}
      </span>
      {expanded && chevron && <ChevronDown size={13} aria-hidden="true" />}
      {attached && <span className="attached-join" aria-hidden="true" />}
      <span className="header-actions-measure" aria-hidden="true">
        {children}
        <span className="header-action-label">{label}</span>
        {chevron && <ChevronDown size={13} />}
      </span>
    </button>
  );
}
