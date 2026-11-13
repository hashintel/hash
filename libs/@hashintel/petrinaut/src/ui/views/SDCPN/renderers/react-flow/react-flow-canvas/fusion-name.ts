import { css } from "@hashintel/ds-helpers/css";

/** The pill a fusion's name shows in, on its knot or over its junction. */
export const fusionNameStyle = css({
  paddingX: "[8px]",
  height: "[20px]",
  display: "flex",
  alignItems: "center",
  borderRadius: "full",
  border: "[1px solid #ddd6fe]",
  backgroundColor: "[white]",
  color: "[#4c1d95]",
  fontSize: "[11px]",
  fontWeight: "medium",
  whiteSpace: "nowrap",
  pointerEvents: "none",
});
