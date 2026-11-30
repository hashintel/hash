import { css } from "@hashintel/ds-helpers/css";

export const containerStyle = css({
  display: "flex",
  flexDirection: "column",
  height: "[100%]",
  paddingTop: "[4px]",
});

export const chartAreaStyle = css({
  position: "relative",
  flex: "[1]",
  minHeight: "[0]",
});

export const legendContainerStyle = css({
  display: "flex",
  alignItems: "center",
  minHeight: "[42px]",
  paddingX: "3",
  paddingY: "1.5",
  borderTopWidth: "thin",
  borderColor: "neutral.bd.subtle",
});

export const tooltipStyle = css({
  position: "absolute",
  pointerEvents: "none",
  backgroundColor: "[color-mix(in srgb, var(--colors-neutral-s120) 85%, transparent)]",
  color: "neutral.s00",
  padding: "[6px 10px]",
  borderRadius: "md",
  fontSize: "[11px]",
  lineHeight: "[1.4]",
  zIndex: "[1000]",
  whiteSpace: "nowrap",
  boxShadow: "[0 2px 8px rgba(0, 0, 0, 0.25)]",
  display: "none",
});

export const tooltipLabelStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "[6px]",
});

export const tooltipDotStyle = css({
  width: "[8px]",
  height: "[8px]",
  borderRadius: "[50%]",
  flexShrink: "[0]",
});

export const tooltipValueStyle = css({
  fontWeight: "semibold",
  marginLeft: "[4px]",
});
