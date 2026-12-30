import { AppBrand } from "./shared/AppBrand";
import { observe, viewState } from "@ui/bindings";
import {
  GitBranch,
  GitCommitHorizontal,
  FileCode2,
  FileText,
  ChevronRight,
  Files,
  History,
  FolderGit2,
  Check,
} from "@ui/icons";
import { WindowControls } from "./WindowControls";
import { gitInfo } from "./ipc/git";
import { files, history, stats } from "./features/sample";
import { Diff } from "./features/Diff";

function HistoryView() {
  return (
    <section className="history">
      <h2>History</h2>
      {history.map(([id, msg, author, date]) => (
        <div key={id}>
          <GitCommitHorizontal size={18} />
          <code>{id}</code>
          <strong>{msg}</strong>
          <span>{author}</span>
          <span>{date}</span>
        </div>
      ))}
    </section>
  );
}
export function Demo({ exit }: { exit: () => void }) {
  const [info, setInfo] = viewState("Checking Git…");
  observe(() => {
    void gitInfo().then(setInfo);
  }, []);
  const [log, setLog] = viewState(false);
  const [file, setFile] = viewState(files[0]);
  const [open, setOpen] = viewState([true, false]);
  const [selected, setSelected] = viewState<string[]>([]);
  const [amend, setAmend] = viewState(false);
  const [messages, setMessages] = viewState(["", history[0][1]]);
  const draft = amend ? 1 : 0;
  return (
    <>
      <header data-tauri-drag-region>
        <AppBrand />
        <div className="project">
          <FolderGit2 size={16} />
          orbit
        </div>
        <div className="branch">
          <GitBranch size={16} />
          feature/cache
        </div>
        <button className="demo" onClick={exit}>
          Exit demo
        </button>
        <WindowControls />
      </header>
      <nav>
        {["Changes", "History"].map((label, i) => {
          const Icon = i ? History : Files;
          return (
            <button
              key={label}
              aria-pressed={log === Boolean(i)}
              onClick={() => setLog(Boolean(i))}
            >
              <Icon size={16} />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>
      <main hidden={log}>
        <aside>
          <div className="tree">
            {["Changes", "Untracked Files"].map((title, i) => {
              const group = files.filter(
                (f) => Boolean(f.untracked) === Boolean(i),
              );
              const count = group.filter((f) =>
                selected.includes(f.path),
              ).length;
              return (
                <section key={title}>
                  <div className="group">
                    <button
                      aria-expanded={open[i]}
                      onClick={() =>
                        setOpen(open.map((v, k) => (i === k ? !v : v)))
                      }
                    >
                      <ChevronRight size={15} />
                      <span>{title}</span>
                      <small>
                        {count ? count + "/" : ""}
                        {group.length}
                      </small>
                    </button>
                    {i === 0 && (
                      <input
                        type="checkbox"
                        aria-label="All changes"
                        checked={count === group.length}
                        ref={(el) => {
                          if (el)
                            el.indeterminate =
                              count > 0 && count < group.length;
                        }}
                        onChange={(e) =>
                          setSelected([
                            ...selected.filter(
                              (path) => !group.some((f) => f.path === path),
                            ),
                            ...(e.target.checked
                              ? group.map((f) => f.path)
                              : []),
                          ])
                        }
                      />
                    )}
                  </div>
                  {open[i] &&
                    group.map((f) => {
                      const parts = f.path.split("/");
                      const name = parts.pop();
                      const Icon = name?.endsWith(".md") ? FileText : FileCode2;
                      return (
                        <div
                          className={"entry " + (file === f ? "current" : "")}
                          key={f.path}
                        >
                          <input
                            type="checkbox"
                            aria-label={f.path}
                            checked={selected.includes(f.path)}
                            onChange={(e) =>
                              setSelected(
                                e.target.checked
                                  ? [...selected, f.path]
                                  : selected.filter((p) => p !== f.path),
                              )
                            }
                          />
                          <button
                            aria-current={file === f}
                            onClick={() => setFile(f)}
                          >
                            <Icon size={15} />
                            <span>{name}</span>
                            <small>{parts.join("/")}</small>
                            <span className={i ? "plus" : "modified"}>
                              {i ? "?" : "M"}
                            </span>
                          </button>
                        </div>
                      );
                    })}
                </section>
              );
            })}
          </div>
          <section className="commit">
            <div>
              <strong>{amend ? "Demo · " + history[0][0] : "Commit"}</strong>
              <label>
                <input
                  type="checkbox"
                  checked={amend}
                  onChange={(e) => setAmend(e.target.checked)}
                />
                Amend
              </label>
            </div>
            <textarea
              aria-label="Commit message"
              placeholder="Commit message"
              value={messages[draft]}
              onChange={(e) =>
                setMessages(
                  messages.map((msg, i) =>
                    i === draft ? e.target.value : msg,
                  ),
                )
              }
            />
            <div className="selection">
              <Check size={14} />
              Selected files: {selected.length}
            </div>
          </section>
        </aside>
        <Diff file={file} />
      </main>
      {log && <HistoryView />}
      <footer>
        <span>{info}</span>
        <span>Demo · No repository connected</span>
        {!log && (
          <span>
            {stats(file).add} added · {stats(file).del} deleted
          </span>
        )}
      </footer>
    </>
  );
}
