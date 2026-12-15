import { useEffect, useState } from "react";
import {
  GitFork,
  GitBranch,
  GitCommitHorizontal,
  FileCode2,
  FileText,
  ChevronRight,
  Files,
  History,
  FolderGit2,
  Check,
} from "lucide-react";
import { WindowControls } from "./WindowControls";
import { gitInfo } from "./ipc/git";
import { files, history, stats } from "./features/sample";
import { Diff } from "./features/Diff";

function HistoryView() {
  return (
    <section className="history">
      <h2>История</h2>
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
  const [info, setInfo] = useState("Проверка Git…");
  useEffect(() => {
    void gitInfo().then(setInfo);
  }, []);
  const [log, setLog] = useState(false);
  const [file, setFile] = useState(files[0]);
  const [open, setOpen] = useState([true, false]);
  const [selected, setSelected] = useState<string[]>([]);
  const [amend, setAmend] = useState(false);
  const [messages, setMessages] = useState(["", history[0][1]]);
  const draft = amend ? 1 : 0;
  return (
    <>
      <header data-tauri-drag-region>
        <div className="brand">
          <GitFork size={23} strokeWidth={2.6} />
          Versit
        </div>
        <div className="project">
          <FolderGit2 size={16} />
          orbit
        </div>
        <div className="branch">
          <GitBranch size={16} />
          feature/cache
        </div>
        <button className="demo" onClick={exit}>
          Выйти из демо
        </button>
        <WindowControls />
      </header>
      <nav>
        {["Изменения", "История"].map((label, i) => {
          const Icon = i ? History : Files;
          return (
            <button
              key={label}
              aria-pressed={log === Boolean(i)}
              onClick={() => setLog(Boolean(i))}
            >
              <Icon size={16} />
              {label}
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
                      {title}
                      <small>
                        {count ? count + "/" : ""}
                        {group.length}
                      </small>
                    </button>
                    {i === 0 && (
                      <input
                        type="checkbox"
                        aria-label="Все изменения"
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
                            {name}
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
              <strong>{amend ? "Демо · " + history[0][0] : "Коммит"}</strong>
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
              aria-label="Сообщение коммита"
              placeholder="Сообщение коммита"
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
              Выбрано файлов: {selected.length}
            </div>
          </section>
        </aside>
        <Diff file={file} />
      </main>
      {log && <HistoryView />}
      <footer>
        <span>{info}</span>
        <span>Демо · Репозиторий не подключён</span>
        {!log && (
          <span>
            {stats(file).add} добавлено · {stats(file).del} удалено
          </span>
        )}
      </footer>
    </>
  );
}
