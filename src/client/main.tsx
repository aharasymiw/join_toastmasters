import "@fontsource-variable/montserrat/wght.css";
import "@fontsource-variable/source-sans-3/wght.css";
import "./styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";

const root = document.getElementById("app");
if (!root) throw new Error("#app is missing from index.html");

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
