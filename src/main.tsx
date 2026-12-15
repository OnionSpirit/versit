import { detached } from "./tabs";
import { DetachedWindow } from "./TabPanel";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./theme/palette.css";
import "./style.css";
createRoot(document.getElementById("root")!).render(
  detached ? <DetachedWindow /> : <App />,
);
