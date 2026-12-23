import { css } from "@hashintel/ds-helpers/css";

export const stack = css({
  display: "flex",
  flexDirection: "column",
  gap: "4",
  minWidth: "0",
});
export const row = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  flexWrap: "wrap",
  minWidth: "0",
});
export const heading = css({
  color: "fg.heading",
  fontWeight: "medium",
  textStyle: "base",
  marginRight: "auto",
});
export const hint = css({ color: "fg.muted", textStyle: "xs" });
export const surface = css({
  bg: "bgSolid.min",
  borderWidth: "[1px]",
  borderStyle: "solid",
  borderColor: "bd.subtle",
  borderRadius: "lg",
  overflow: "hidden",
});
