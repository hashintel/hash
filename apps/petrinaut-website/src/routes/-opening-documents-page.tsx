import { hostFontFamily } from "../shared/host-font-family";

/** Shown while a route waits for the browser's storage to open. */
export const OpeningDocumentsPage = () => (
  <p
    role="status"
    style={{
      color: "#4b5563",
      fontFamily: hostFontFamily,
      fontSize: 14,
      margin: 0,
      padding: 24,
    }}
  >
    Opening your documents…
  </p>
);
