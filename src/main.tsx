import init from "../generated/diff/diff.js";
import { detached } from "./tabs";
import { DetachedWindow } from "./TabPanel";
import { mount } from "@ui/bindings";
import { HintLayer } from "./shared/Tooltip";
import { App } from "./App";
import "./theme/palette.css";
import "./style.css";
import "./theme/layout.css";
import "./theme/attached.css";
import { observeScrollEdges } from "./shared/scrollEdges";
async function start() {
  await init();
  const page = mount(
    document.getElementById("root")!,
    <>
      <HintLayer />
      {detached ? <DetachedWindow /> : <App />}
    </>,
  );

  const stopObserving = observeScrollEdges();

  // Keep the WASM mount alive even across WebView garbage collections.
  const dispose = () => {
    stopObserving();
    page.unmount();
  };
  window.addEventListener("unload", dispose, { once: true });
  if (import.meta.hot)
    import.meta.hot.dispose(() => {
      window.removeEventListener("unload", dispose);
      dispose();
    });
}
void start();
