import { CircleAlert, CircleCheck, Loader, X } from "@ui/icons";
import {
  observe,
  afterLayout,
  viewRef,
  viewState,
  type View,
  portal,
} from "@ui/bindings";
import "./error-notice.css";

const resultDuration = 6000;

type NoticeProps = { message: View; onDismiss?: () => void };

export function ErrorNotice(props: NoticeProps & { message: string }) {
  return <Notice key={props.message} {...props} kind="error" />;
}
export function OperationNotice({
  pending = false,
  ...props
}: NoticeProps & { pending?: boolean }) {
  return (
    <Notice
      key={
        pending
          ? "progress"
          : typeof props.message === "string"
            ? "result:" + props.message
            : "result"
      }
      {...props}
      kind={pending ? "progress" : "result"}
    />
  );
}

// Native modal dialogs make the rest of the window inert. Give each dialog
// its own fixed stack so dismissal remains available and minimization hides it.
function Notice({
  message,
  onDismiss,
  kind,
}: NoticeProps & { kind: "error" | "progress" | "result" }) {
  const error = kind === "error";
  const [hovered, setHovered] = viewState(false);
  const [focused, setFocused] = viewState(false);
  const remaining = viewRef(resultDuration);
  const dismissCallback = viewRef(onDismiss);
  dismissCallback.current = onDismiss;
  const ring = viewRef<SVGCircleElement>(null);
  const Icon = error ? CircleAlert : kind === "progress" ? Loader : CircleCheck;
  const marker = viewRef<HTMLTemplateElement>(null);
  const [target, setTarget] = viewState<HTMLElement>();
  const [dismissed, setDismissed] = viewState(false);
  afterLayout(() => {
    const node = marker.current;
    if (!node) return;
    if (dismissed) return;
    const owner = node.closest("dialog:not(.branch-menu)") ?? document.body;
    let item: HTMLElement | undefined;
    function remove() {
      const stack = item?.parentElement;
      item?.remove();
      if (stack && !stack.childElementCount) stack.remove();
      item = undefined;
    }
    function sync() {
      if (node?.closest("[hidden]")) {
        remove();
        setTarget(undefined);
        setHovered(false);
        setFocused(false);
        return;
      }
      if (item) return;
      let stack = owner.querySelector<HTMLElement>(":scope > .error-stack");
      if (!stack) {
        stack = document.createElement("section");
        stack.className = "error-stack";
        stack.setAttribute("aria-label", "Notifications");
        owner.append(stack);
      }
      item = document.createElement("div");
      stack.append(item);
      setTarget(item);
    }
    sync();
    const observer = new MutationObserver(sync);
    for (
      let ancestor = node.parentElement;
      ancestor && ancestor !== owner;
      ancestor = ancestor.parentElement
    )
      observer.observe(ancestor, {
        attributes: true,
        attributeFilter: ["hidden"],
      });
    return () => {
      observer.disconnect();
      remove();
    };
  }, [dismissed]);
  const paused = hovered || focused || !target;
  observe(() => {
    if (kind !== "result" || dismissed || paused) return;
    const started = performance.now();
    const circle = ring.current;
    // The animation and timeout share the same remaining duration, even
    // when the portal was temporarily hidden or the user paused to read.
    const animation = circle?.animate?.(
      [
        { strokeDashoffset: String(1 - remaining.current / resultDuration) },
        { strokeDashoffset: "1" },
      ],
      { duration: remaining.current, fill: "forwards" },
    );
    const timer = setTimeout(() => {
      setDismissed(true);
      dismissCallback.current?.();
    }, remaining.current);
    return () => {
      clearTimeout(timer);
      remaining.current = Math.max(
        0,
        remaining.current - (performance.now() - started),
      );
      animation?.cancel();
      if (circle)
        circle.style.strokeDashoffset = String(
          1 - remaining.current / resultDuration,
        );
    };
  }, [kind, dismissed, paused, target]);
  return (
    <>
      <template ref={marker} />
      {target &&
        !dismissed &&
        portal(
          <div
            role={error ? "alert" : "status"}
            className={error ? "error-island" : "operation-notice"}
            data-kind={kind}
            onPointerEnter={() => setHovered(true)}
            onPointerLeave={() => setHovered(false)}
            onFocusCapture={() => setFocused(true)}
            onBlurCapture={(event) => {
              if (
                !event.currentTarget.contains(
                  event.relatedTarget instanceof Node
                    ? event.relatedTarget
                    : null,
                )
              )
                setFocused(false);
            }}
          >
            <Icon aria-hidden="true" size={18} />
            <span>{message}</span>
            <button
              type="button"
              className="dismiss-notice"
              aria-label={error ? "Dismiss error" : "Dismiss result"}
              onClick={() => {
                setDismissed(true);
                onDismiss?.();
              }}
            >
              {kind === "result" && (
                <svg
                  className="notice-countdown"
                  viewBox="0 0 28 28"
                  aria-hidden="true"
                >
                  <circle
                    cx="14"
                    cy="14"
                    r="12"
                    className="notice-countdown-track"
                  />
                  <circle
                    ref={ring}
                    cx="14"
                    cy="14"
                    r="12"
                    pathLength="1"
                    className="notice-countdown-progress"
                  />
                </svg>
              )}
              <X size={16} />
            </button>
          </div>,
          target,
        )}
    </>
  );
}
