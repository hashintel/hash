import { css } from "@hashintel/ds-helpers/css";

/** For a panel's `Form.Section`, whose fields and controls are `sm`. */
export const panelFields = css({
  /* Fields 30px high, as Salt's `md` are, with `sm` text to match their labels. */
  "& [data-part='form-field']": { leading: "[1.25]" },
  "& [data-part='descriptionBottom'], & [data-part='errors']": {
    leading: "normal",
  },
  /* Lighter than a form's labels, so they don't outweigh the section's heading. */
  "& [data-layout='inline'] > div > :first-child, & [data-part='form-field']:not([data-layout]) > :first-child":
    { fontWeight: "normal" },
});
