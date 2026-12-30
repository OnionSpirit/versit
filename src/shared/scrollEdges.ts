import "./scroll-edges.css";
import { readMetric } from "../theme/metrics";

// Only lists, never editor buffers, patches or the horizontal tab strip.
const lists = [
  ".changes-tree-scroll",
  ".tree",
  ".history",
  "dialog ul",
  ".changes-rail",
  ".log-table",
  ".global-timeline",
  ".outgoing-list",
  ".log-branches",
  ".project-branches",
  ".tabs-menu-scroll",
  ".project-menu-recent",
  ".branch-menu-roots",
  ".side-submenu",
  ".diff-graph",
  ".stash-content aside",
  ".batch-main:not(.transfer-main, :has(.batch-commit-content, .outgoing))",
  ".batch-commit-tree",
  ".amend-files ul",
  ".commit-confirm ul",
  ".navigation-recent",
  ".repository-rail",
  ".sync-heading",
  "[data-scroll-list]",
].join(",");

const jumpDuration = 260;
const interruptEvents = ["wheel", "touchstart", "pointerdown", "keydown"];
const rows =
  ".log-row, .outgoing-row, .changes-file, .changes-directory > summary, .file-row, .menu-row, .batch-row, .stash-entry, .entry, .branch-filter, .branch-source-results > button, .diff-graph button, .navigation-recent-entry, li:not(.scroll-jumps)";

function visibleRows(list: HTMLElement, count: number): HTMLElement[] {
  // Measuring every file on each tree mutation makes long lists stutter.
  const records: HTMLElement[] = [];
  for (const selector of [rows, "button:not([data-scroll-jump])"]) {
    for (const row of list.querySelectorAll<HTMLElement>(selector)) {
      if (
        row.offsetHeight > 0 &&
        !row.closest("[hidden],dialog:not([open])") &&
        getComputedStyle(row).visibility !== "hidden" &&
        !row.querySelector(rows)
      ) {
        const card = row.matches(".root-heading")
          ? row.closest<HTMLElement>(
              '.log-repository:has(.log-root-toggle[aria-expanded="false"])',
            )
          : null;
        records.push(card ?? row);
      }
      if (records.length >= count) break;
    }
    if (records.length) break;
  }
  return records;
}

type JumpControls = {
  layer: HTMLElement;
  top: HTMLButtonElement;
  bottom: HTMLButtonElement;
  dispose: () => void;
};
const controls = new WeakMap<HTMLElement, JumpControls>();

function updateAvailability(list: HTMLElement, remaining: number) {
  const above = list.scrollTop > 1;
  const below = remaining > 1;
  list.toggleAttribute("data-scroll-above", above);
  list.toggleAttribute("data-scroll-below", below);
  const jumps = controls.get(list);
  if (jumps) {
    jumps.top.hidden = !above;
    jumps.bottom.hidden = !below;
  }
}

function addControls(list: HTMLElement) {
  const layer = document.createElement(list.matches("ul, ol") ? "li" : "div");
  layer.className = "scroll-jumps";
  let frame = 0;
  const cancel = () => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  };
  const interrupt = (event: Event) => {
    if (
      event.type === "keydown" &&
      !(
        event instanceof KeyboardEvent &&
        [
          "ArrowUp",
          "ArrowDown",
          "PageUp",
          "PageDown",
          "Home",
          "End",
          " ",
        ].includes(event.key)
      )
    )
      return;
    cancel();
  };
  for (const type of interruptEvents)
    list.addEventListener(type, interrupt, { passive: true });
  const dispose = () => {
    cancel();
    for (const type of interruptEvents)
      list.removeEventListener(type, interrupt);
  };
  const makeButton = (direction: "top" | "bottom") => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "list-chevron";
    button.dataset.scrollJump = direction;
    button.setAttribute("aria-label", "Scroll to " + direction);
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      cancel();
      const hadFocus = document.activeElement === button;
      const start = list.scrollTop;
      const started = performance.now();
      const reduced = window.matchMedia?.(
        "(prefers-reduced-motion: reduce)",
      ).matches;
      const finish = () => {
        if (hadFocus && document.activeElement === button) {
          const other =
            controls.get(list)?.[direction === "top" ? "bottom" : "top"];
          if (other && !other.hidden) other.focus({ preventScroll: true });
        }
      };
      const step = (now: number) => {
        if (!list.isConnected || list.closest("[hidden],dialog:not([open])")) {
          cancel();
          return;
        }
        const progress = reduced
          ? 1
          : Math.min(1, Math.max(0, (now - started) / jumpDuration));
        const max = Math.max(0, list.scrollHeight - list.clientHeight);
        const end = direction === "top" ? 0 : max;
        const eased = 1 - (1 - progress) ** 3;
        // Hold the final two pixels until the last frame. Otherwise rounding
        // may hide the focused arrow before the reverse action can take over.
        const position = start + (end - start) * eased;
        list.scrollTop =
          progress === 1
            ? end
            : direction === "top"
              ? Math.max(position, Math.min(start, 2))
              : Math.min(position, Math.max(start, max - 2));
        updateAvailability(list, max - list.scrollTop);
        if (progress < 1) frame = requestAnimationFrame(step);
        else {
          frame = 0;
          finish();
        }
      };
      step(started);
    });
    layer.append(button);
    return button;
  };
  const top = makeButton("top"),
    bottom = makeButton("bottom");
  controls.set(list, { layer, top, bottom, dispose });
  list.prepend(layer);
}

export function measureEdges(list: HTMLElement) {
  const style = getComputedStyle(list);
  for (const [name, value] of [
    ["top", style.paddingTop],
    ["bottom", style.paddingBottom],
    ["left", style.paddingLeft],
    ["right", style.paddingRight],
  ]) {
    list.style.setProperty("--scroll-inset-" + name, value || "0px");
  }
  // Pseudo-elements and the jump overlay are flex items too. Cancel the
  // extra row gap so showing an edge never moves rows or creates overflow.
  const gap =
    style.display === "flex" && style.flexDirection === "column"
      ? parseFloat(style.rowGap) || 0
      : 0;
  list.style.setProperty("--scroll-edge-gap", gap + "px");
  const viewport = list.clientHeight;
  const overflow = list.scrollHeight - viewport;
  const remaining = overflow - list.scrollTop;
  const visibleCount = readMetric("--list-visible-rows", list);
  const records = visibleRows(list, visibleCount);
  const row = records[0];
  const rowHeight = records.length
    ? Math.max(
        ...records.map((record) => {
          const css = getComputedStyle(record);
          return (
            record.offsetHeight +
            (parseFloat(css.marginTop) || 0) +
            (parseFloat(css.marginBottom) || 0)
          );
        }),
      )
    : readMetric("--space-32", list);
  const rowGap = row
    ? parseFloat(getComputedStyle(row.parentElement!).rowGap) || 0
    : 0;
  const reserved =
    rowHeight * visibleCount + rowGap * Math.max(0, visibleCount - 1);
  const padding =
    (parseFloat(style.paddingTop) || 0) +
    (parseFloat(style.paddingBottom) || 0);
  // Two partial rows can consume one whole slot while scrolling. At the
  // ends, the list's own padding occupies that space instead.
  const spare = viewport - reserved - Math.max(padding, rowHeight + rowGap);
  const edgeBudget = Math.max(0, Math.floor(spare / 2));
  const count =
    parseFloat(getComputedStyle(row ?? list).fontSize) >= 16 ? 2 : 3;
  const height = Math.min(
    Math.ceil(viewport * 0.6),
    rowHeight * count,
    edgeBudget,
  );
  list.style.setProperty("--scroll-edge", height + "px");
  list.style.setProperty("--scroll-viewport", viewport + "px");
  list.toggleAttribute("data-scroll-compact", edgeBudget < 22);
  const jumps = controls.get(list);
  if (overflow > 1 && viewport > 0) {
    if (!jumps || jumps.layer.parentElement !== list) {
      jumps?.dispose();
      jumps?.layer.remove();
      addControls(list);
    }
  } else if (jumps) {
    jumps.dispose();
    jumps.layer.remove();
    controls.delete(list);
  }
  updateAvailability(list, remaining);
}

// Lists are mounted in the main document and in dialog portals. Track content
// as well as the viewport so loading, virtual rows and collapsed folders work.
export function observeScrollEdges() {
  const registered = new Map<HTMLElement, ResizeObserver>();
  function register(list: HTMLElement) {
    if (registered.has(list)) return;
    const update = () => measureEdges(list);
    const observer = new ResizeObserver(update);
    registered.set(list, observer);
    observer.observe(list);
    for (const child of list.children) observer.observe(child);
    list.addEventListener("scroll", scroll, { passive: true });
    update();
  }
  function scroll(event: Event) {
    const list = event.currentTarget as HTMLElement;
    updateAvailability(
      list,
      list.scrollHeight - list.clientHeight - list.scrollTop,
    );
  }
  function remove(list: HTMLElement, observer: ResizeObserver) {
    observer.disconnect();
    list.removeEventListener("scroll", scroll);
    controls.get(list)?.dispose();
    controls.get(list)?.layer.remove();
    controls.delete(list);
    registered.delete(list);
  }
  function discover(element: Element) {
    if (element instanceof HTMLElement && element.matches(lists))
      register(element);
    element.querySelectorAll<HTMLElement>(lists).forEach(register);
  }
  const mutations = new MutationObserver((records) => {
    const changed = new Set<HTMLElement>();
    for (const record of records) {
      if (!(record.target instanceof Element)) continue;
      // Fixed top-layer hints never change list geometry.
      if (record.addedNodes.length + record.removedNodes.length === 1) {
        const node = record.addedNodes[0] ?? record.removedNodes[0];
        if (
          node instanceof HTMLElement &&
          (node.classList.contains("versit-tooltip") ||
            node.classList.contains("scroll-jumps"))
        )
          continue;
      }
      const list = record.target.closest<HTMLElement>(lists);
      if (list) changed.add(list);
      for (const node of record.addedNodes)
        if (node instanceof HTMLElement) {
          discover(node);
          if (list === record.target) registered.get(list)?.observe(node);
        }
      if (list && list === record.target)
        for (const node of record.removedNodes)
          if (node instanceof HTMLElement)
            registered.get(list)?.unobserve(node);
    }
    for (const [list, observer] of registered)
      if (!list.isConnected) remove(list, observer);
    changed.forEach((list) => {
      if (list.isConnected) measureEdges(list);
    });
  });
  discover(document.body);
  mutations.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["open"],
  });
  return () => {
    mutations.disconnect();
    registered.forEach((observer, list) => remove(list, observer));
  };
}
