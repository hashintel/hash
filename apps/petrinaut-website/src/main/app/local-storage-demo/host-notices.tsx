import type { ReactNode } from "react";

/**
 * Where the host's notices sit: centred below Petrinaut's 64px top bar and the
 * view switch under it, and stacked above its side panels (z-index 1097) and
 * bar (1100), so neither can hide them. Clicks pass through to the editor,
 * except on a notice that takes them.
 */
export const HostNotices = ({ children }: { children: ReactNode }) => (
  <div
    style={{
      alignItems: "center",
      display: "flex",
      flexDirection: "column",
      fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif",
      fontSize: 14,
      gap: 8,
      left: "50%",
      maxWidth: "calc(100vw - 32px)",
      pointerEvents: "none",
      position: "fixed",
      top: 112,
      transform: "translateX(-50%)",
      zIndex: 1200,
    }}
  >
    {children}
  </div>
);
