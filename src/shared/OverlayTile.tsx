import { observe, afterLayout, viewRef, type View } from "@ui/bindings";
import { PanelLeftClose, X, type LucideIcon } from "@ui/icons";
import { repositoryName } from "../repositoryView";
import { Tooltip } from "./Tooltip";
import "./overlay.css";

export function OverlayTile({
  title,
  heading,
  className,
  visible,
  close,
  minimize,
  children,
  tools,
}: {
  title: string;
  heading?: { icon: LucideIcon; label: string; path: string };
  className: string;
  visible: boolean;
  close: () => void;
  minimize: () => void;
  children: View;
  tools?: View;
}) {
  const ref = viewRef<HTMLDialogElement>(null);
  const scrolls = viewRef(
    new Map<HTMLElement, { top: number; left: number }>(),
  );
  const nestedModals = viewRef<HTMLDialogElement[]>([]);
  const backdropPress = viewRef(false);
  const focusTarget = viewRef<HTMLElement | null>(null);
  // Wait for the closing dialog to finish restoring focus
  // and for the trigger to become enabled again before moving focus back.
  observe(() => {
    if (!visible) return;
    const dialog = ref.current;
    return () => {
      const target = focusTarget.current;
      if (
        target?.isConnected &&
        !document.querySelector("dialog[open]") &&
        (document.activeElement === document.body ||
          dialog?.contains(document.activeElement))
      )
        target.focus({ preventScroll: true });
      focusTarget.current = null;
    };
  }, [visible]);
  afterLayout(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const remember = (event: Event) => {
      if (dialog.open && event.target instanceof HTMLElement)
        scrolls.current.set(event.target, {
          top: event.target.scrollTop,
          left: event.target.scrollLeft,
        });
    };
    dialog.addEventListener("scroll", remember, true);
    return () => dialog.removeEventListener("scroll", remember, true);
  }, []);
  afterLayout(() => {
    const dialog = ref.current;
    if (!dialog || !visible) return;
    focusTarget.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    backdropPress.current = false;
    dialog.showModal();
    const initial =
      dialog.querySelector<HTMLElement>("[data-initial-focus]:enabled") ??
      dialog.querySelector<HTMLElement>(".overlay-heading h2");
    initial?.focus({ preventScroll: true });
    const restoreScroll = () => {
      for (const [element, position] of scrolls.current) {
        if (element === dialog || dialog.contains(element)) {
          element.scrollTop = position.top;
          element.scrollLeft = position.left;
        } else scrolls.current.delete(element);
      }
    };
    for (const nested of nestedModals.current) {
      if (dialog.contains(nested) && !nested.open) nested.showModal();
    }
    nestedModals.current = [];
    restoreScroll();
    const frame = requestAnimationFrame(restoreScroll);
    return () => {
      cancelAnimationFrame(frame);
      // Capture the final scroll offset even if the last scroll event
      // is still queued. Avoid measuring every row of a large changes tree.
      for (const element of [dialog, ...scrolls.current.keys()]) {
        if (dialog.contains(element))
          scrolls.current.set(element, {
            top: element.scrollTop,
            left: element.scrollLeft,
          });
        else scrolls.current.delete(element);
      }
      // A minimized parent must never leave a modal descendant on screen.
      nestedModals.current = [
        ...dialog.querySelectorAll<HTMLDialogElement>("dialog[open]"),
      ];
      for (const nested of [...nestedModals.current].reverse())
        nested.close?.();
      dialog.close?.();
    };
  }, [visible]);
  return (
    <dialog
      ref={ref}
      className={"overlay-tile " + className}
      aria-label={title}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        close();
      }}
      onPointerDown={(e) => {
        const box = e.currentTarget.getBoundingClientRect();
        backdropPress.current =
          e.target === e.currentTarget &&
          (e.clientX < box.left ||
            e.clientX > box.right ||
            e.clientY < box.top ||
            e.clientY > box.bottom);
      }}
      onPointerCancel={() => {
        backdropPress.current = false;
      }}
      onClick={(e) => {
        const startedOutside = backdropPress.current;
        backdropPress.current = false;
        if (!startedOutside || e.target !== e.currentTarget) return;
        const box = e.currentTarget.getBoundingClientRect();
        if (
          e.clientX < box.left ||
          e.clientX > box.right ||
          e.clientY < box.top ||
          e.clientY > box.bottom
        )
          minimize();
      }}
    >
      <header
        className={
          heading
            ? "overlay-heading operation-heading attached-strip"
            : "overlay-heading"
        }
      >
        <h2 tabIndex={-1}>
          {heading ? (
            <>
              <heading.icon size={19} aria-hidden="true" />
              {heading.label}
              <span data-hint={heading.path}>
                {repositoryName(heading.path)}
              </span>
            </>
          ) : (
            title
          )}
        </h2>
        {tools}
        <Tooltip label="Minimize">
          <button aria-label="Minimize" onClick={minimize}>
            <PanelLeftClose size={17} />
          </button>
        </Tooltip>
        <Tooltip label="Close">
          <button className="tile-close" aria-label="Close" onClick={close}>
            <X size={17} />
          </button>
        </Tooltip>
      </header>
      {children}
    </dialog>
  );
}
