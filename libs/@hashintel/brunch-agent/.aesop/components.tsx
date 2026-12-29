import { ThemeState, type GlobalProvider } from "@lunelson/aesop";
import { useRef } from "react";

import { PortalContainerContext } from "@hashintel/ds-components";
import "@hashintel/petrinaut/styles.css";

import "./sandbox.css";

const themeSurface = {
  background: "var(--colors-neutral-s00)",
  color: "var(--colors-fg-heading)",
};

/**
 * Wraps every story as Petrinaut's editor wraps Brunch: `.petrinaut-root`
 * declares the design system's tokens, an element inside it carries the theme
 * Aesop selects, and overlays (tooltips, menus) open in its last child, which
 * generates no box, so they keep the scoped styles.
 */
export const Provider: GlobalProvider = ({ children, globalState }) => {
  const dark =
    globalState.theme === ThemeState.Dark ||
    (globalState.theme === ThemeState.Auto &&
      window.matchMedia("(prefers-color-scheme: dark)").matches);
  const overlayHostRef = useRef<HTMLDivElement>(null);
  return (
    <PortalContainerContext value={overlayHostRef}>
      <div className="petrinaut-root">
        <div data-theme={dark ? "dark" : "light"} style={themeSurface}>
          {children}
          <div ref={overlayHostRef} style={{ display: "contents" }} />
        </div>
      </div>
    </PortalContainerContext>
  );
};
