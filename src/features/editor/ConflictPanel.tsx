import { Tooltip } from "../../shared/Tooltip";
import { useMemo, useState } from "react";
import type { Sides } from "../../ipc/editor";
import type { MergeState } from "../../ipc/merge";
import { blocks, type Block } from "./blocks";

export function ConflictPanel({
  sides,
  state,
  text,
  disabled,
  accept,
}: {
  sides: Sides;
  state?: MergeState;
  text: string;
  disabled: boolean;
  accept: (block: Block, insert: string) => void;
}) {
  const found = useMemo(() => blocks(text), [text]);
  const [selected, setSelected] = useState(0);
  const index = Math.min(selected, found.length - 1);
  const current = found[index];
  const rebase = state?.kind === "rebase";
  const ours = rebase
    ? "Rebase base"
    : state?.kind === "unmerged"
      ? "Stage 2"
      : "HEAD";
  const theirs = rebase
    ? "Replayed commit"
    : state?.kind === "revert"
      ? "Parent of reverted commit"
      : state?.kind === "unmerged"
        ? "Stage 3"
        : "Incoming changes";
  const [whole, setWhole] = useState(false);
  return (
    <section className="conflict-panel">
      <div className="block-tools">
        {current ? (
          <>
            <Tooltip inline label="Previous conflict">
              <button
                aria-label="Previous conflict"
                disabled={index <= 0}
                onClick={() => setSelected(index - 1)}
              >
                ↑
              </button>
            </Tooltip>
            <span>
              Block {index + 1} of {found.length}
            </span>
            <Tooltip inline label="Next conflict">
              <button
                aria-label="Next conflict"
                disabled={index >= found.length - 1}
                onClick={() => setSelected(index + 1)}
              >
                ↓
              </button>
            </Tooltip>
          </>
        ) : (
          <span>Review the result before staging.</span>
        )}
        <label>
          <input
            type="checkbox"
            checked={whole}
            onChange={(e) => setWhole(e.target.checked)}
          />{" "}
          Whole files
        </label>
        <details>
          <summary>Base · {sides.base.oid.slice(0, 10)}</summary>
          <pre>{sides.base.text}</pre>
        </details>
      </div>
      <div className="conflict-sides">
        {(["ours", "theirs"] as const).map((key) => {
          const rev =
            state?.kind === "unmerged"
              ? null
              : key === "ours"
                ? state?.head
                : state?.kind === "revert"
                  ? null
                  : state?.other;
          return (
            <section key={key}>
              <strong data-hint={rev ?? undefined}>
                {key === "ours" ? ours : theirs} {rev?.slice(0, 10)}
              </strong>
              <small data-hint={sides[key].oid}>
                {" "}
                · blob {sides[key].oid.slice(0, 10)}
              </small>
              <pre>{current && !whole ? current[key] : sides[key].text}</pre>
              {current && !whole && (
                <button
                  className={"accept-" + key}
                  disabled={disabled}
                  onClick={() => accept(current, current[key])}
                >
                  Accept {key === "ours" ? "left" : "right"} block
                </button>
              )}
            </section>
          );
        })}
      </div>
      <strong>Result · working file</strong>
    </section>
  );
}
