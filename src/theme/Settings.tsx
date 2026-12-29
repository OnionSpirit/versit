import { Settings as Gear, Palette } from "lucide-react";
import { useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { OverlayTile } from "../shared/OverlayTile";
import { useTiles } from "../shared/useTiles";
import { ThemeSwitch } from "./ThemeSwitch";
import { readMode, selectMode, followTheme, key } from "./theme";
import "./settings.css";

export function Settings() {
  const tiles = useTiles<"settings">();
  // Keep the window in sync even when the tile is closed.
  const [mode, setMode] = useState(readMode);
  useLayoutEffect(() => followTheme(mode), [mode]);
  useLayoutEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === key || event.key === null) setMode(readMode());
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  return (
    <>
      <button
        type="button"
        className="settings-trigger"
        aria-label="Settings"
        data-hint="Settings"
        aria-haspopup="dialog"
        aria-expanded={tiles.active === "settings"}
        onClick={(event) => tiles.open("settings", event.currentTarget)}
      >
        <Gear size={18} aria-hidden="true" />
      </button>
      {tiles.mounted.includes("settings") &&
        createPortal(
          <OverlayTile
            title="Settings"
            className="settings-tile"
            visible={tiles.active === "settings"}
            minimize={tiles.minimize}
            close={() => tiles.close("settings")}
          >
            <section
              className="appearance"
              aria-labelledby="appearance-heading"
            >
              <h3 id="appearance-heading">
                <Palette size={17} aria-hidden="true" />
                Appearance
              </h3>
              <ThemeSwitch
                mode={mode}
                onChange={(value) => {
                  selectMode(value);
                  setMode(value);
                }}
              />
            </section>
          </OverlayTile>,
          document.body,
        )}
    </>
  );
}
