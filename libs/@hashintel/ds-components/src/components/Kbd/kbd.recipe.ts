import { sva } from "@hashintel/ds-helpers/css";

import { srOnly } from "../../util/css-mixins";

export const styles = sva({
  slots: ["root", "label", "keycap", "key"],
  base: {
    root: {
      position: "relative",
      display: "inline-flex",
      alignItems: "center",
      flexShrink: "0",
      height: "[1lh]",
      verticalAlign: "top",
      whiteSpace: "nowrap",
      "--kbd-font-scale": "0.85",
      "--kbd-key-scale": "1.8",
      "--kbd-key-size":
        "round(1em * var(--kbd-font-scale) * var(--kbd-key-scale), 1px)",
    },
    label: {
      ...srOnly,
      userSelect: "none",
    },
    keycap: {
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      boxSizing: "border-box",
      minWidth: "[round(1em * var(--kbd-key-scale), 1px)]",
      height: "[round(1em * var(--kbd-key-scale), 1px)]",
      paddingInline: "[0.4em]",
      fontFamily: "body",
      fontSize: "[calc(1em * var(--kbd-font-scale))]",
      fontWeight: "[450]",
      lineHeight: "[1]",
      borderWidth: "[1px]",
      borderStyle: "solid",
      borderRadius: "sm",
    },
    key: {
      fontFamily: "body",
      fontSize: "[1em]",
    },
  },
  variants: {
    variant: {
      outline: {
        keycap: {
          color: "neutral.s110",
          backgroundColor: "bg.surface",
          borderColor: "bd.solid",
        },
      },
      soft: {
        keycap: {
          color: "[inherit]",
          backgroundColor:
            "[color-mix(in srgb, currentColor 10%, transparent)]",
          borderColor: "[color-mix(in srgb, currentColor 30%, transparent)]",
        },
      },
      naked: {
        keycap: {
          minWidth: "0",
          paddingInline: "0",
          color: "[inherit]",
          borderWidth: "[0px]",
        },
      },
    },
    platform: {
      apple: { keycap: { gap: "[0.3em]" } },
      pc: { keycap: { gap: "0" } },
    },
  },
  defaultVariants: {
    variant: "outline",
    platform: "pc",
  },
});
