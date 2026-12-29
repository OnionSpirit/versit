import { Tooltip } from "../shared/Tooltip";
import { useDiffDisplay } from "./diffPreferences";
import { Columns2, Rows2, FileCode2 } from "lucide-react";
import { stats, type Change } from "./sample";
function code(line: string) {
  return line
    .split(
      /(\b(?:use|pub|const|fn|impl|self|let|mod|false|true)\b|\b[A-Z]\w*\b|\b\d+\b|"[^"]*")/g,
    )
    .map((token, i) => {
      if (i % 2 === 0) return token;
      const style = token.startsWith('"')
        ? "green"
        : /^\d/.test(token)
          ? "peach"
          : /^[A-Z]/.test(token)
            ? "yellow"
            : "mauve";
      return (
        <span key={i} style={{ color: "var(--" + style + ")" }}>
          {token}
        </span>
      );
    });
}
function line(number: number | null, value: string | null, sign: string) {
  return (
    <div
      className={
        "line " +
        (value === null
          ? "blank"
          : sign === "+"
            ? "added"
            : sign === "-"
              ? "removed"
              : "")
      }
    >
      <span className="number">{number}</span>
      <b>{sign}</b>
      <code>{value !== null && code(value)}</code>
    </div>
  );
}
export function Diff({ file }: { file: Change }) {
  const { split, setSplit } = useDiffDisplay();
  let left = file.start,
    right = file.start;
  const { add, del } = stats(file);
  return (
    <section className="diff">
      <div className="diffbar">
        <FileCode2 size={16} />
        <strong>{file.path}</strong>
        <span className="plus">+{add}</span>
        <span className="minus">−{del}</span>
        <div className="views">
          {[true, false].map((side) => {
            const Icon = side ? Columns2 : Rows2;
            const name = side ? "Side by side" : "Unified diff";
            return (
              <Tooltip inline key={name} label={name}>
                <button
                  aria-label={name}
                  aria-pressed={split === side}
                  onClick={() => setSplit(side)}
                >
                  <Icon size={16} />
                </button>
              </Tooltip>
            );
          })}
        </div>
      </div>
      <div className="sides">
        {split ? (
          <>
            <span>HEAD</span>
            <span>Working copy</span>
          </>
        ) : (
          <span>HEAD → Working copy</span>
        )}
      </div>
      <div
        className="source"
        key={file.path + split}
        tabIndex={0}
        aria-label="Diff"
      >
        {file.lines.map((row, i) => {
          const change = typeof row !== "string";
          const [before, after] = change ? row : [row, row];
          const l = before === null ? null : left++,
            r = after === null ? null : right++;
          return (
            <div key={i} className={split ? "pair" : ""}>
              {(split || (change && l !== null)) &&
                line(l, before, change && l !== null ? "-" : " ")}
              {(split || r !== null) &&
                line(r, after, change && r !== null ? "+" : " ")}
            </div>
          );
        })}
      </div>
    </section>
  );
}
