import "./styles/index.css";
import "./styles/ide.css";
import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./app/App";
import { Providers } from "./app/providers";
import { refuseStrayContextMenus } from "./app/strayContextMenu";
import { refuseStrayDrops } from "./app/strayDrops";

refuseStrayContextMenus(window);
refuseStrayDrops(window);

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <Providers>
      <App />
    </Providers>
  </React.StrictMode>,
);
