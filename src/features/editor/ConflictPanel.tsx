import { Tooltip } from "../../shared/Tooltip";
import { derived, viewState, type View } from "@ui/bindings";
import type { Sides } from "../../ipc/editor";
import type { MergeState } from "../../ipc/merge";
import { SourcePreview } from "./SourcePreview";
import { blocks, type Block } from "./blocks";

export function ConflictPanel({
  sides,
  state,
  text,
  disabled,
  accept,
  result,
  reveal,
  path = "",
}: {
  sides: Sides;
  path?: string;
  state?: MergeState;
  text: string;
  disabled: boolean;
  accept: (block: Block, insert: string) => void;
  result?: View;
  reveal?: (block: Block) => void;
}) {
  const found = derived(() => blocks(text), [text]);
  const [selected, setSelected] = viewState(0);
  const [whole, setWhole] = viewState(false);
  const [replace, setReplace] = viewState<"ours" | "theirs" | null>(null);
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
  function select(index: number) {
    setSelected(index);
    if (found[index]) reveal?.(found[index]);
  }
  function side(key: "ours" | "theirs") {
    const rev =
      state?.kind === "unmerged"
        ? null
        : key === "ours"
          ? state?.head
          : state?.kind === "revert"
            ? null
            : state?.other;
    return (
      <section
        className={"conflict-source conflict-source-" + key}
        aria-label={key === "ours" ? "Left source" : "Right source"}
      >
        <header>
          <strong data-hint={rev ?? undefined}>
            {key === "ours" ? ours : theirs} {rev?.slice(0, 10)}
          </strong>
          <small data-hint={sides[key].oid}>
            blob {sides[key].oid.slice(0, 10)}
          </small>
        </header>
        {result ? (
          <SourcePreview
            text={current && !whole ? current[key] : sides[key].text}
            path={path}
            label={key === "ours" ? "Left source text" : "Right source text"}
          />
        ) : (
          <pre tabIndex={0}>
            {current && !whole ? current[key] : sides[key].text}
          </pre>
        )}
        {current && !whole ? (
          <button
            className={"accept-" + key}
            disabled={disabled}
            onClick={() => accept(current, current[key])}
          >
            Accept {key === "ours" ? "left" : "right"} block
          </button>
        ) : (
          <button disabled={disabled} onClick={() => setReplace(key)}>
            Use {key === "ours" ? "left" : "right"} file…
          </button>
        )}
      </section>
    );
  }
  return (
    <section
      className={"conflict-panel" + (result ? " conflict-three-way" : "")}
    >
      <div className="block-tools">
        {current ? (
          <>
            <Tooltip inline label="Previous conflict">
              <button
                aria-label="Previous conflict"
                disabled={index <= 0}
                onClick={() => select(index - 1)}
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
                onClick={() => select(index + 1)}
              >
                ↓
              </button>
            </Tooltip>
            <button
              disabled={disabled}
              onClick={() => accept(current, current.ours + current.theirs)}
            >
              Accept both
            </button>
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
          <pre tabIndex={0}>{sides.base.text}</pre>
        </details>
      </div>
      {replace && (
        <section role="alertdialog" aria-label="Replace result">
          <p>
            Replace the entire result with the{" "}
            {replace === "ours" ? "left" : "right"} file? Manual edits in this
            buffer will be replaced.
          </p>
          <button autoFocus onClick={() => setReplace(null)}>
            Cancel
          </button>
          <button
            disabled={disabled}
            onClick={() => {
              accept(
                { from: 0, to: text.length, ours: "", theirs: "" },
                sides[replace].text
                  .replace(/^\uFEFF/, "")
                  .replace(/\r\n/g, "\n"),
              );
              setReplace(null);
            }}
          >
            Replace result
          </button>
        </section>
      )}
      {result ? (
        <div className="conflict-compare">
          {side("ours")}
          <section className="conflict-result" aria-label="Editable result">
            <header>
              <strong>Result</strong>
              <small>Working file</small>
            </header>
            {result}
          </section>
          {side("theirs")}
        </div>
      ) : (
        <>
          <div className="conflict-sides">
            {side("ours")}
            {side("theirs")}
          </div>
          <strong>Result</strong>
          <small>Working file</small>
        </>
      )}
    </section>
  );
}
