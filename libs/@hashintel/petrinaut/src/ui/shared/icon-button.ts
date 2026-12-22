import { css } from "@hashintel/ds-helpers/css";

/** A button that holds one icon: the one that opens a request for the assistant, and those of the request line. */
export const iconButtonStyle = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  flexShrink: "0",
  width: "[28px]",
  height: "[28px]",
  borderRadius: "md",
  color: "neutral.s90",
  cursor: "pointer",
  _hover: { backgroundColor: "neutral.a20", color: "neutral.s120" },
  _focusVisible: {
    outlineWidth: "[2px]",
    outlineStyle: "solid",
    outlineColor: "blue.s60",
  },
});
