import { Tooltip } from "../shared/Tooltip";
import { Moon, Sun, Monitor } from "lucide-react";
import { modes, type Mode } from "./theme";

const options = {
  dark: {
    label: "Dark",
    icon: Moon,
    description: "Catppuccin Mocha for low light",
  },
  light: {
    label: "Light",
    icon: Sun,
    description: "Catppuccin Latte for daylight",
  },
  system: {
    label: "System",
    icon: Monitor,
    description: "Match the desktop theme",
  },
};

export function ThemeSwitch({
  mode,
  onChange,
}: {
  mode: Mode;
  onChange: (mode: Mode) => void;
}) {
  return (
    <>
      <div className="theme" role="radiogroup" aria-label="Theme">
        <span
          className="slider"
          style={{
            transform: "translateX(" + modes.indexOf(mode) * 100 + "%)",
          }}
        />
        {modes.map((value) => {
          const { icon: Icon, label } = options[value];
          return (
            <Tooltip inline key={value} label={label}>
              <label>
                <input
                  id={"theme-" + value}
                  type="radio"
                  name="theme"
                  aria-label={label}
                  aria-describedby={"theme-description-" + value}
                  checked={mode === value}
                  onChange={() => onChange(value)}
                />
                <Icon size={18} aria-hidden="true" />
              </label>
            </Tooltip>
          );
        })}
      </div>
      <div className="theme-descriptions">
        {modes.map((value) => (
          <label
            key={value}
            htmlFor={"theme-" + value}
            data-selected={mode === value}
          >
            <strong>{options[value].label}</strong>
            <small id={"theme-description-" + value}>
              {options[value].description}
            </small>
          </label>
        ))}
      </div>
    </>
  );
}
