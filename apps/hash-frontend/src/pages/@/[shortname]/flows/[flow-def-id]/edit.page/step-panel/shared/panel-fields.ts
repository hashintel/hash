import { css } from "@hashintel/ds-helpers/css";

/** For a panel's `Form.Section`, whose fields and controls are `sm`. */
export const panelFields = css({
  /* One column of labels, as wide as the run view's, so every step's fields start at the same place. */
  gridTemplateColumns: "minmax(88px, 30%) minmax(0, 1fr) auto",
  columnGap: "2",
  "& [data-layout='inline'] > div": { columnGap: "2" },
  /* A label can be a property's title, so one long word breaks rather than running under the field. */
  "& [data-layout='inline'] > div > :first-child": { overflowWrap: "anywhere" },
  /* Fields 30px high, as Salt's `md` are, with `sm` text to match their labels. */
  "& [data-part='form-field']": { leading: "[1.25]" },
  "& [data-part='descriptionBottom'], & [data-part='errors']": {
    leading: "normal",
  },
  /* Lighter than a form's labels, so they don't outweigh the section's heading. */
  "& [data-layout='inline'] > div > :first-child, & [data-part='form-field']:not([data-layout]) > :first-child":
    { fontWeight: "normal" },
});
