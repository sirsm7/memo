import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.jsx";
import { ErrorBoundary } from "./components/ErrorBoundary.jsx";
import { THEME_STORAGE_KEY } from "./components/UiPrimitives.jsx";
import { cleanupLegacyLocalStorageAuth } from "./lib/auth.js";
import "@fontsource-variable/plus-jakarta-sans";
import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import "@fontsource/ibm-plex-sans/700.css";
import "./index.css";

function hydrateThemeBeforeMount() {
  try {
    if (typeof document === "undefined" || typeof window === "undefined") {
      return;
    }
    const saved = window.localStorage?.getItem(THEME_STORAGE_KEY);
    document.documentElement.classList.toggle("dark", saved === "dark");
  } catch {
    return;
  }
}

hydrateThemeBeforeMount();
cleanupLegacyLocalStorageAuth();

const rootElement = document.getElementById("root");

if (!rootElement) {
  throw new Error("Elemen akar #root tidak ditemui dalam DOM.");
}

createRoot(rootElement).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
