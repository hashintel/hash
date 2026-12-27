import { sva } from "@hashintel/ds-helpers/css";

export const styles = sva({
  slots: ["helpIcon", "button"],
  base: {
    button: {
      position: "relative",
      whiteSpace: "nowrap",
      flexShrink: "0",
      width: "[round(0.93em, 1px)]",
      height: "[round(0.93em, 1px)]",
      color: "fg.subtle",
      display: "inline-block",
    },
    helpIcon: {
      position: "absolute",
      left: "0",
      width: "[100% !important]",
      minWidth: "[100% !important]",
      height: "[100% !important]",
    },
  },
  variants: {
    align: {
      top: {
        button: {
          top: "[round(-0.05em, 0.5px)]",
          marginLeft: "[round(0.28em, 0.25px)]",
          verticalAlign: "text-top",
        },
      },
      center: {
        button: {
          top: "[round(-0.055em, 1px)]",
          marginLeft: "[round(0.28em, 0.5px)]",
          verticalAlign: "middle",
        },
      },
    },
  },
  defaultVariants: {
    align: "top",
  },
});
