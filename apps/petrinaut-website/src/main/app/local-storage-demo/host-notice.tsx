import { hostFontFamily } from "../../../shared/host-font-family";

import type { ReactNode } from "react";

/**
 * A notice of the host, centred below Petrinaut's 58px top bar and stacked
 * above its side panels (z-index 1097) and bar (1100), so neither can hide it.
 */
export const HostNotice = ({ children }: { children: ReactNode }) => (
  <div
    style={{
      alignItems: "center",
      display: "flex",
      flexDirection: "column",
      fontFamily: hostFontFamily,
      fontSize: 14,
      gap: 8,
      left: "50%",
      maxWidth: "calc(100vw - 32px)",
      pointerEvents: "none",
      position: "fixed",
      top: 74,
      transform: "translateX(-50%)",
      zIndex: 1200,
    }}
  >
    <p
      role="alert"
      style={{
        background: "#fff1f0",
        border: "1px solid #ffa39e",
        borderRadius: 8,
        boxShadow: "0 2px 8px rgba(20, 33, 50, 0.12)",
        color: "#a8071a",
        margin: 0,
        padding: "10px 12px",
      }}
    >
      {children}
    </p>
  </div>
);
