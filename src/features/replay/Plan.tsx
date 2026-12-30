import { ArrowDown, ArrowUp, GripVertical } from "@ui/icons";
import { viewState } from "@ui/bindings";
import type { ReplayPreview, ReplayStep } from "../../ipc/replay";
import { ScrollingLabel } from "../../shared/ScrollingLabel";

export function planProblem(steps: ReplayStep[]) {
  const kept = steps.filter((s) => s.action !== "drop");
  if (steps.length === 0) return "";
  if (!kept.length) return "Keep at least one commit.";
  if (["squash", "fixup"].includes(kept[0].action))
    return "The first retained commit cannot be squashed or fixed up.";
  if (
    kept.some(
      (s) =>
        (s.action === "reword" || s.action === "squash") && !s.message?.trim(),
    )
  )
    return "Enter a commit message for each Reword or Squash.";
  return "";
}

export function Plan({
  preview,
  steps,
  change,
  disabled,
}: {
  preview: ReplayPreview;
  steps: ReplayStep[];
  change: (steps: ReplayStep[]) => void;
  disabled: boolean;
}) {
  const [drag, setDrag] = viewState<number>();
  const [over, setOver] = viewState<number>();
  const items = new Map(preview.commits.map((c) => [c.oid, c]));
  function move(from: number, to: number) {
    if (disabled || from === to || to < 0 || to >= steps.length) return;
    const next = steps.slice();
    next.splice(to, 0, ...next.splice(from, 1));
    change(next);
  }
  function update(i: number, step: ReplayStep) {
    change(steps.map((s, k) => (i === k ? step : s)));
  }
  const problem = planProblem(steps);
  return (
    <section className="replay-plan">
      <div className="plan-heading">
        <strong>Interactive rebase</strong>
        <span>Oldest first · Drag to reorder</span>
      </div>
      <ol data-scroll-list aria-label="Rebase sequence">
        {steps.map((step, i) => {
          const commit = items.get(step.oid)!;
          const previous = steps
            .slice(0, i)
            .reverse()
            .find((s) => s.action !== "drop" && s.action !== "fixup");
          const caption = commit.subject || commit.oid.slice(0, 10);
          return (
            <li
              key={step.oid}
              data-action={step.action}
              data-over={over === i || undefined}
              onDragOver={(e) => {
                if (drag !== undefined) {
                  e.preventDefault();
                  setOver(i);
                }
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (drag !== undefined) move(drag, i);
                setDrag(undefined);
                setOver(undefined);
              }}
            >
              <div className="plan-step">
                <span
                  className="drag-step"
                  draggable={!disabled}
                  onDragStart={(e) => {
                    setDrag(i);
                    if (!e.dataTransfer) return;
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", step.oid);
                  }}
                  onDragEnd={() => {
                    setDrag(undefined);
                    setOver(undefined);
                  }}
                >
                  <GripVertical size={17} />
                </span>
                <select
                  value={step.action}
                  disabled={disabled}
                  aria-label={"Action for " + caption}
                  onChange={(e) => {
                    const action = e.target.value as ReplayStep["action"];
                    const prior =
                      previous &&
                      (previous.message ?? items.get(previous.oid)?.message);
                    const message =
                      action === "reword"
                        ? commit.message
                        : action === "squash"
                          ? [prior, commit.message].filter(Boolean).join("\n\n")
                          : undefined;
                    update(i, { oid: step.oid, action, message });
                  }}
                >
                  {(
                    [
                      "pick",
                      "reword",
                      "edit",
                      "squash",
                      "fixup",
                      "drop",
                    ] as const
                  ).map((action) => (
                    <option key={action} value={action}>
                      {action[0].toUpperCase() + action.slice(1)}
                    </option>
                  ))}
                </select>
                <code>{step.oid.slice(0, 8)}</code>
                <ScrollingLabel>{caption}</ScrollingLabel>
                <button
                  disabled={disabled || !i}
                  aria-label={"Move up " + caption}
                  onClick={() => move(i, i - 1)}
                >
                  <ArrowUp size={16} />
                </button>
                <button
                  disabled={disabled || i === steps.length - 1}
                  aria-label={"Move down " + caption}
                  onClick={() => move(i, i + 1)}
                >
                  <ArrowDown size={16} />
                </button>
              </div>
              {(step.action === "reword" || step.action === "squash") && (
                <textarea
                  rows={3}
                  disabled={disabled}
                  value={step.message ?? ""}
                  aria-label={"Message for " + caption}
                  onChange={(e) =>
                    update(i, { ...step, message: e.target.value })
                  }
                />
              )}
              {step.action === "edit" && (
                <small>Pause to amend this commit before continuing.</small>
              )}
              {step.action === "drop" && (
                <small>This commit will be removed from the branch.</small>
              )}
              {previous &&
                (step.action === "squash" || step.action === "fixup") && (
                  <small>
                    Combine with {previous.oid.slice(0, 8)}
                    {step.action === "fixup" ? " and discard this message" : ""}
                  </small>
                )}
            </li>
          );
        })}
      </ol>
      {problem && <p role="status">{problem}</p>}
    </section>
  );
}
