/// <reference types="vite/client" />

import { ThemeState, type GlobalProvider } from "@lunelson/aesop";

// oxlint-disable-next-line no-restricted-imports -- The sandbox is a host, and loads Petrinaut's stylesheet as the website does.
import "@hashintel/petrinaut/styles.css";

import "./sandbox.css";

const themeSurface = {
  background: "var(--colors-neutral-s00)",
  color: "var(--colors-fg-heading)",
};

/**
 * The design system's tokens are declared on `.petrinaut-root`, outranking its
 * dark tokens on the same element, so they switch only on an element inside
 * it that carries the theme; that element repeats the root's surface, which
 * the root resolves with its own tokens. Its `_dark` conditions read the
 * theme Aesop sets on `<html>`, above the root.
 */
export const Provider: GlobalProvider = ({ children, globalState }) => {
  const dark =
    globalState.theme === ThemeState.Dark ||
    (globalState.theme === ThemeState.Auto &&
      window.matchMedia("(prefers-color-scheme: dark)").matches);
  return (
    <div className="petrinaut-root">
      <div data-theme={dark ? "dark" : "light"} style={themeSurface}>
        {children}
      </div>
    </div>
  );
};
