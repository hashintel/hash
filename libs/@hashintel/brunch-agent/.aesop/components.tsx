/// <reference types="vite/client" />

import { ThemeState, type GlobalProvider } from "@lunelson/aesop";
// oxlint-disable-next-line no-restricted-imports -- The sandbox is a host, and gives the design system's overlays their place as the editor does.
import { useRef } from "react";

// oxlint-disable-next-line no-restricted-imports -- The sandbox is a host, and gives the design system's overlays their place as the editor does.
import { PortalContainerContext } from "@hashintel/ds-components";
// oxlint-disable-next-line no-restricted-imports -- The sandbox is a host, and loads Petrinaut's stylesheet as the website does.
import "@hashintel/petrinaut/styles.css";

import "./sandbox.css";

const themeSurface = {
  background: "var(--colors-neutral-s00)",
  color: "var(--colors-fg-heading)",
};

/** Generates no box, so an overlay is laid out as a child of its parent. */
const overlayHostStyle = { display: "contents" };

/**
 * The design system's tokens are declared on `.petrinaut-root`, outranking its
 * dark tokens on the same element, so they switch only on an element inside
 * it that carries the theme; that element repeats the root's surface, which
 * the root resolves with its own tokens. Its `_dark` conditions read the
 * theme Aesop sets on `<html>`, above the root.
 *
 * The design system's overlays (tooltips, menus) open in the last child of
 * that element, through `PortalContainerContext`, as Petrinaut's editor gives
 * them a place inside its scoped root; at document body they would fall
 * outside the scope and lose the design system's styles. The child generates
 * no box, so an overlay is laid out as a child of the themed element.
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
          <div ref={overlayHostRef} style={overlayHostStyle} />
        </div>
      </div>
    </PortalContainerContext>
  );
};
