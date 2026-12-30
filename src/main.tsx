import { preloadDiffEngine } from "./features/diffEngine";
import { detached } from "./tabs";
import { DetachedWindow } from "./TabPanel";
import { createRoot } from "react-dom/client";
import { HintLayer } from "./shared/Tooltip";
import { App } from "./App";
import "./theme/palette.css";
import "./style.css";
import "./theme/layout.css";
import "./theme/attached.css";
createRoot(document.getElementById("root")!).render(
  <>
    <HintLayer />
    {detached ? <DetachedWindow /> : <App />}
  </>,
);

import { observeScrollEdges } from "./shared/scrollEdges";
const stopObserving = observeScrollEdges();
preloadDiffEngine();
if (import.meta.hot) import.meta.hot.dispose(stopObserving);
