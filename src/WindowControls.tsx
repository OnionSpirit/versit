import { flushTab } from "./tabs";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Minus, Square, Copy, X, PanelTopOpen } from "lucide-react";
import { useEffect, useState } from "react";
import { ThemeSwitch } from "./theme/ThemeSwitch";

export function WindowControls({ detached = false }: { detached?: boolean }) {
  const [max, setMax] = useState(false);
  const win = isTauri() ? getCurrentWindow() : null;
  useEffect(() => {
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
  const maximize = max ? "Восстановить" : "Развернуть";
  const close = detached ? "Вернуть вкладку в главное окно" : "Закрыть";
  return (
    <>
      <ThemeSwitch />
      {win && (
        <div className="window-buttons">
          <button
            aria-label="Свернуть"
            title="Свернуть"
            onClick={() => win.minimize()}
          >
            <Minus size={16} />
          </button>
          <button
            aria-label={maximize}
            title={maximize + " · Полный экран по F11"}
            onClick={() => win.toggleMaximize()}
          >
            {max ? <Copy size={14} /> : <Square size={14} />}
          </button>
          <button
            className={detached ? "dock" : "quit"}
            aria-label={close}
            title={close}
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
