import { flushTab } from "./tabs";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Minus, Square, Copy, X, PanelTopOpen } from "@ui/icons";
import { observe, viewState } from "@ui/bindings";
import { Settings } from "./theme/Settings";

export function WindowControls({ detached = false }: { detached?: boolean }) {
  const [max, setMax] = viewState(false);
  const win = isTauri() ? getCurrentWindow() : null;
  observe(() => {
    if (!isTauri()) return;
    const current = getCurrentWindow();
    const sync = () => void current.isMaximized().then(setMax);
    const fullScreen = (event: KeyboardEvent) => {
      if (event.key === "F11") {
        event.preventDefault();
        void current
          .isFullscreen()
          .then((value) => current.setFullscreen(!value));
      }
    };
    sync();
    window.addEventListener("keydown", fullScreen);
    window.addEventListener("resize", sync);
    return () => {
      window.removeEventListener("resize", sync);
      window.removeEventListener("keydown", fullScreen);
    };
  }, []);
  const maximize = max ? "Restore" : "Maximize";
  const close = detached ? "Return tab to main window" : "Close";
  return (
    <>
      <Settings />
      {win && (
        <div className="window-buttons">
          <button aria-label="Minimize" onClick={() => win.minimize()}>
            <Minus size={16} />
          </button>
          <button aria-label={maximize} onClick={() => win.toggleMaximize()}>
            {max ? <Copy size={14} /> : <Square size={14} />}
          </button>
          <button
            className={detached ? "dock" : "quit"}
            aria-label={close}
            onClick={async () => {
              if (detached) await flushTab();
              await win.close();
            }}
          >
            {detached ? <PanelTopOpen size={17} /> : <X size={17} />}
          </button>
        </div>
      )}
    </>
  );
}
