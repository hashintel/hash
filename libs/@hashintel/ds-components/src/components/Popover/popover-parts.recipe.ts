import { css } from "@hashintel/ds-helpers/css";

import { formSizes } from "../../util/form-size.recipe";

/**
 * Frame drawn around the header / body / footer panels by `Popover.Container`,
 * matching the `@hashintel/petrinaut` popover.
 */
export const containerStyles = css({
  display: "flex",
  flexDirection: "column",
  minHeight: "0",
  backgroundColor: "neutral.s25",
  borderRadius: "xl",
  overflow: "hidden",
  boxShadow:
    "[0 0 0 1px rgba(0, 0, 0, 0.08), 0 4px 12px -4px rgba(0, 0, 0, 0.12), 0 12px 28px -8px rgba(0, 0, 0, 0.14)]",
});

export const headerStyles = css({
  paddingX: "3",
  paddingY: "1.5",
});

export const headerTitleStyles = css({
  // One line is as tall as the xs close button, so the two share a centre
  ...formSizes.variants.sizes.xs,
  paddingY: "[calc(var(--form-padding-y) + var(--form-border-width))]",
  fontWeight: "medium",
  color: "neutral.s100",
  textTransform: "uppercase",
  letterSpacing: "uppercase",
});

export const headerActionsStyles = css({
  // Floated (rather than a flex sibling) so a multi-line title wraps around the
  // actions instead of pushing them to the vertical centre.
  float: "end",
  display: "flex",
  alignItems: "center",
  gap: "1",
  marginLeft: "2",
});
