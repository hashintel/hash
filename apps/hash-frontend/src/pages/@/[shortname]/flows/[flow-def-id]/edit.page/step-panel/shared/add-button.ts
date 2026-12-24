import { css } from "@hashintel/ds-helpers/css";

/** For a panel's "Add …" ghost buttons, in the field labels' colour and weight. */
export const addButton = css({
  alignSelf: "flex-start",
  fontWeight: "normal",
  "&:not([aria-disabled=true])": { color: "fg.body" },
});
