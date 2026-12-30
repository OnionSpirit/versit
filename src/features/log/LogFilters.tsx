import {
  type ReactNode,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  ArrowLeft,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ListFilter,
} from "lucide-react";
import type { Query } from "../../ipc/history";
import { useAttachedDropdown } from "../../shared/useAttachedDropdown";
import "./log-filters.css";

type Key = "search" | "author" | "path" | "since" | "until";
type Props = {
  children?: ReactNode;
  head?: string | null;
  query: Pick<Query, Key>;
  onChange: (key: Key, value: string) => void;
  onReset: () => void;
};
const keys: Key[] = ["search", "author", "path", "since", "until"];
const iso = (date: Date) =>
  `${String(date.getFullYear()).padStart(4, "0")}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
function makeDate(year: number, month: number, day: number) {
  const value = new Date(0);
  value.setHours(12, 0, 0, 0);
  value.setFullYear(year, month - 1, day);
  return value;
}
function validDate(day: number, month: number, year: number) {
  const value = makeDate(year, month, day);
  return year > 0 &&
    year <= 9999 &&
    value.getFullYear() === year &&
    value.getMonth() === month - 1 &&
    value.getDate() === day
    ? value
    : null;
}
function parse(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return (match && validDate(+match[3], +match[2], +match[1])) || new Date();
}
const displayDate = (date: Date) =>
  `${String(date.getDate()).padStart(2, "0")}.${String(date.getMonth() + 1).padStart(2, "0")}.${String(date.getFullYear()).padStart(4, "0")}`;
function maskDate(value: string) {
  const digits = value.replace(/\D/g, "").slice(0, 8);
  return [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4)]
    .filter(Boolean)
    .join(".");
}
function readDate(value: string) {
  const parts = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(value);
  return parts ? validDate(+parts[1], +parts[2], +parts[3]) : null;
}
const plus = (date: Date, days: number) =>
  makeDate(date.getFullYear(), date.getMonth() + 1, date.getDate() + days);

export function LogFilters({
  children,
  head,
  query,
  onChange,
  onReset,
}: Props) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const dateInput = useRef<HTMLInputElement>(null);
  const focusDay = useRef(false);
  const caret = useRef<number | null>(null);
  const [draft, setDraft] = useState("");
  const returnDate = useRef<string | null>(null);
  const [open, setOpen] = useState(false);
  const [calendar, setCalendar] = useState<"since" | "until" | null>(null);
  const [day, setDay] = useState(() => new Date());
  const count = keys.filter((key) => query[key]).length;
  function close() {
    panel.current?.hidePopover?.();
    setOpen(false);
    setCalendar(null);
  }
  useLayoutEffect(() => {
    if (!open) return;
    const node = panel.current!;
    node.showPopover?.();
    node.querySelector<HTMLInputElement>("input")?.focus();
  }, [open]);
  useAttachedDropdown(open, trigger, panel, "right");
  useLayoutEffect(() => {
    if (calendar && focusDay.current) {
      focusDay.current = false;
      panel.current
        ?.querySelector<HTMLButtonElement>(`[data-day="${iso(day)}"]`)
        ?.focus();
    } else if (returnDate.current) {
      panel.current
        ?.querySelector<HTMLButtonElement>(
          `[data-date="${returnDate.current}"]`,
        )
        ?.focus();
      returnDate.current = null;
    }
  }, [calendar, day]);
  useLayoutEffect(() => {
    if (
      caret.current !== null &&
      document.activeElement === dateInput.current
    ) {
      dateInput.current?.setSelectionRange(caret.current, caret.current);
      caret.current = null;
    }
  }, [draft]);
  function editDate(value: string, position: number) {
    const next = maskDate(value);
    const digits = value.slice(0, position).replace(/\D/g, "").length;
    caret.current = Math.min(
      next.length,
      digits + (digits > 2 ? 1 : 0) + (digits > 4 ? 1 : 0),
    );
    setDraft(next);
    const parsed = readDate(next);
    if (parsed) setDay(parsed);
    else {
      const digits = next.replace(/\D/g, "");
      const month = +digits.slice(2, 4);
      const year = digits.length === 8 ? +digits.slice(4) : day.getFullYear();
      if (
        digits.length >= 4 &&
        month >= 1 &&
        month <= 12 &&
        year >= 1 &&
        year <= 9999
      ) {
        const last = makeDate(year, month + 1, 0).getDate();
        setDay(
          makeDate(
            year,
            month,
            Math.min(Math.max(+digits.slice(0, 2), 1), last),
          ),
        );
      }
    }
  }
  const typedDate = readDate(draft);
  const invalidDate = !!draft && !typedDate;
  function returnToDate() {
    returnDate.current = calendar;
    setCalendar(null);
  }
  function moveFocus(date: Date) {
    if (date.getFullYear() < 1 || date.getFullYear() > 9999) return;
    focusDay.current = true;
    setDay(date);
    setDraft(displayDate(date));
  }
  function select(date: Date) {
    if (calendar && date.getFullYear() >= 1 && date.getFullYear() <= 9999)
      onChange(calendar, iso(date));
    returnToDate();
  }
  const first = makeDate(day.getFullYear(), day.getMonth() + 1, 1);
  const start = plus(first, -(first.getDay() + 6) % 7);
  return (
    <div className="log-filter-heading">
      {head !== undefined && (
        <code className="log-head" data-hint={head ?? "No commits"}>
          HEAD {head?.slice(0, 8) ?? "—"}
        </code>
      )}
      <button
        ref={trigger}
        type="button"
        className="log-filter-trigger attached-trigger"
        aria-label="Filters"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <ListFilter size={17} /> <span>Filters</span>
        {count > 0 && (
          <span
            className="log-filter-count"
            aria-label={`${count} active filter${count === 1 ? "" : "s"}`}
          >
            {count}
          </span>
        )}
      </button>
      {children}
      {open && (
        <div
          ref={panel}
          id={id}
          popover={
            typeof HTMLElement.prototype.showPopover === "function"
              ? "auto"
              : undefined
          }
          className="log-filter-popup attached-dropdown"
          role="dialog"
          aria-label="Commit filters"
          onToggle={(event) => {
            if ((event.nativeEvent as ToggleEvent).newState === "closed") {
              setOpen(false);
              setCalendar(null);
            }
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              if (calendar) returnToDate();
              else {
                close();
                trigger.current?.focus();
              }
            }
          }}
        >
          <span className="attached-join" aria-hidden="true" />
          <div className="log-filter-content">
            <div className="log-filter-fields" hidden={!!calendar}>
              {(
                [
                  ["search", "Search commits", "Message or hash"],
                  ["author", "Author", "Author"],
                  ["path", "File path", "File path"],
                ] as const
              ).map(([key, label, placeholder]) => (
                <label key={key}>
                  {label}
                  <input
                    aria-label={label}
                    placeholder={placeholder}
                    value={query[key]}
                    onChange={(event) => onChange(key, event.target.value)}
                  />
                </label>
              ))}
              <div className="log-filter-dates">
                {(["since", "until"] as const).map((key) => (
                  <label key={key}>
                    {key === "since" ? "Since" : "Until"}
                    <button
                      type="button"
                      data-date={key}
                      aria-label={key === "since" ? "Since" : "Until"}
                      aria-expanded={calendar === key}
                      onClick={() => {
                        const value = parse(query[key]);
                        focusDay.current = true;
                        setDay(value);
                        setDraft(query[key] ? displayDate(value) : "");
                        setCalendar(key);
                      }}
                    >
                      <CalendarDays size={15} />
                      <span>{query[key] || "Any date"}</span>
                    </button>
                  </label>
                ))}
              </div>
              <button
                type="button"
                className="log-filter-reset"
                onClick={onReset}
              >
                All commits
              </button>
            </div>
            {calendar && (
              <div
                className="log-filter-calendar"
                aria-label={`${calendar === "since" ? "Since" : "Until"} calendar`}
              >
                <div className="log-calendar-entry">
                  <label>
                    <span>Date</span>
                    <input
                      ref={dateInput}
                      aria-label="Date"
                      inputMode="numeric"
                      autoComplete="off"
                      placeholder="DD.MM.YYYY"
                      value={draft}
                      aria-invalid={invalidDate}
                      aria-describedby={id + "-date-format"}
                      onFocus={(event) => event.currentTarget.select()}
                      onChange={(event) =>
                        editDate(
                          event.target.value,
                          event.target.selectionStart ??
                            event.target.value.length,
                        )
                      }
                      onPaste={(event) => {
                        const text = event.clipboardData.getData("text").trim();
                        const parsed = /^\d{4}-\d{2}-\d{2}$/.test(text)
                          ? parse(text)
                          : null;
                        if (parsed && iso(parsed) === text) {
                          event.preventDefault();
                          const value = displayDate(parsed);
                          editDate(value, value.length);
                        }
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          if (typedDate) select(typedDate);
                        } else if (
                          (event.key === "Backspace" ||
                            event.key === "Delete") &&
                          event.currentTarget.selectionStart ===
                            event.currentTarget.selectionEnd
                        ) {
                          const position =
                            event.currentTarget.selectionStart ?? 0;
                          const backward = event.key === "Backspace";
                          const index = backward ? position - 1 : position;
                          if (draft[index] === ".") {
                            event.preventDefault();
                            const remove = backward ? index - 1 : index + 1;
                            editDate(
                              draft.slice(0, remove) + draft.slice(remove + 1),
                              remove,
                            );
                          }
                        }
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    className="log-calendar-back"
                    onClick={returnToDate}
                  >
                    <ArrowLeft size={14} aria-hidden="true" />
                    <span>Back</span>
                  </button>
                  <button
                    type="button"
                    className="log-calendar-apply"
                    disabled={!typedDate}
                    onClick={() => typedDate && select(typedDate)}
                  >
                    Apply date
                  </button>
                </div>
                <small id={id + "-date-format"} className="log-calendar-format">
                  {invalidDate
                    ? draft.length === 10
                      ? "Enter a valid date."
                      : "Complete DD.MM.YYYY."
                    : "DD.MM.YYYY"}
                </small>
                <div className="log-calendar-heading">
                  <button
                    type="button"
                    aria-label="Previous month"
                    disabled={day.getFullYear() === 1 && day.getMonth() === 0}
                    onClick={() =>
                      setDay(makeDate(day.getFullYear(), day.getMonth(), 1))
                    }
                  >
                    <ChevronLeft size={17} />
                  </button>
                  <span aria-live="polite">
                    {day.toLocaleDateString("en-US", {
                      month: "long",
                      year: "numeric",
                    })}
                  </span>
                  <button
                    type="button"
                    aria-label="Next month"
                    disabled={
                      day.getFullYear() === 9999 && day.getMonth() === 11
                    }
                    onClick={() =>
                      setDay(makeDate(day.getFullYear(), day.getMonth() + 2, 1))
                    }
                  >
                    <ChevronRight size={17} />
                  </button>
                </div>
                <div className="log-calendar-week" aria-hidden="true">
                  {["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((name) => (
                    <span key={name}>{name}</span>
                  ))}
                </div>
                <div
                  className="log-calendar-days"
                  role="group"
                  aria-label="Choose date"
                  onKeyDown={(event) => {
                    if (
                      !(event.target instanceof HTMLElement) ||
                      !event.target.dataset.day
                    )
                      return;
                    const shifts: Record<string, number> = {
                      ArrowLeft: -1,
                      ArrowRight: 1,
                      ArrowUp: -7,
                      ArrowDown: 7,
                      Home: -(day.getDay() + 6) % 7,
                      End: 6 - ((day.getDay() + 6) % 7),
                    };
                    if (event.key in shifts) {
                      event.preventDefault();
                      const next = plus(day, shifts[event.key]);
                      moveFocus(next);
                    } else if (
                      event.key === "PageUp" ||
                      event.key === "PageDown"
                    ) {
                      event.preventDefault();
                      const next = makeDate(
                        day.getFullYear(),
                        day.getMonth() + (event.key === "PageUp" ? 0 : 2),
                        1,
                      );
                      moveFocus(next);
                    }
                  }}
                >
                  {Array.from({ length: 42 }, (_, index) => {
                    const date = plus(start, index),
                      value = iso(date);
                    return (
                      <button
                        type="button"
                        key={value}
                        data-day={value}
                        disabled={
                          date.getFullYear() < 1 || date.getFullYear() > 9999
                        }
                        data-outside={date.getMonth() !== day.getMonth()}
                        tabIndex={value === iso(day) ? 0 : -1}
                        aria-label={date.toLocaleDateString("en-US", {
                          weekday: "long",
                          year: "numeric",
                          month: "long",
                          day: "numeric",
                        })}
                        aria-pressed={
                          (typedDate ? iso(typedDate) : query[calendar]) ===
                          value
                        }
                        onClick={() => moveFocus(date)}
                      >
                        {date.getDate()}
                      </button>
                    );
                  })}
                </div>
                <div className="log-calendar-actions">
                  <button type="button" onClick={() => select(new Date())}>
                    Today
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onChange(calendar, "");
                      returnToDate();
                    }}
                  >
                    Clear date
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
