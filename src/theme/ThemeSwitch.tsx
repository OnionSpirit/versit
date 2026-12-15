import { useLayoutEffect, useState } from "react";
import { Moon, Sun, Monitor } from "lucide-react";
import { modes, readMode, selectMode, followTheme } from "./theme";
const labels = { dark: "Тёмная", light: "Светлая", system: "Системная" };
const icons = { dark: Moon, light: Sun, system: Monitor };
export function ThemeSwitch() {
  const [mode, setMode] = useState(readMode);
  useLayoutEffect(() => followTheme(mode), [mode]);
  useLayoutEffect(() => {
    const sync = () => setMode(readMode());
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  return (
    <div className="theme" role="radiogroup" aria-label="Тема оформления">
      <span
        className="slider"
        style={{ transform: "translateX(" + modes.indexOf(mode) * 100 + "%)" }}
      />
      {modes.map((value) => {
        const Icon = icons[value];
        return (
          <label key={value} title={labels[value]}>
            <input
              type="radio"
              name="theme"
              aria-label={labels[value]}
              checked={mode === value}
              onChange={() => {
                selectMode(value);
                setMode(value);
              }}
            />
            <Icon size={15} aria-hidden="true" />
          </label>
        );
      })}
    </div>
  );
}
