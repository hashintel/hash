import { sva } from "@hashintel/ds-helpers/css";

export const styles = sva({
  slots: ["error", "icon"],
  base: {
    error: {
      display: "flex",
      alignItems: "center",
      gap: "1",
      color: "red.s100",
      fontFamily: "body",
      fontWeight: "normal",
      textStyle: "xs",
      "& + &": { marginTop: "0.5" },
    },
    icon: {
      alignSelf: "flex-start",
      marginTop: "[calc((1lh - round(1em, 2px)) / 2)]",
      flexShrink: "0",
      width: "[round(1em, 2px) !important]",
      minWidth: "[round(1em, 2px) !important]",
      height: "[round(1em, 2px) !important]",
    },
  },
  variants: {
    size: {
      xxs: { error: { textStyle: "xxs" } },
      xs: { error: { textStyle: "xxs" } },
      sm: { error: { textStyle: "xs" } },
      md: { error: { textStyle: "xs" } },
      lg: { error: { textStyle: "sm" } },
    },
    direction: {
      left: { error: { textAlign: "left" } },
      right: { error: { textAlign: "right", justifyContent: "flex-end" } },
    },
    disabled: {
      true: {
        error: {
          color: "[color-mix(in oklab, {colors.red.s110}, white 40%)]",
        },
      },
    },
  },
});
