import { sva } from "@hashintel/ds-helpers/css";

import { srOnly } from "../../util/css-mixins";

export const styles = sva({
  slots: ["container", "root", "firstLine", "control", "label", "input"],
  base: {
    root: {
      position: "relative",
      display: "inline-flex",
      width: "[fit-content]",
      gap: "[6px]",
      // The dot's box sits on one line of the label's text style; the root's own box hugs it.
      marginBlock: "[calc((var(--radio-size) - 1lh) / 2)]",
      cursor: "pointer",
      "&:has(input:disabled)": {
        cursor: "unset",
        color: "neutral.s75",
      },
    },
    firstLine: {
      display: "flex",
      alignItems: "center",
      flexShrink: "0",
    },
    control: {
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      flexShrink: "0",
      width: "var(--radio-size)",
      height: "var(--radio-size)",
      marginBlock: "[calc((1lh - var(--radio-size)) / 2)]",
      color: "neutral.s00",
      backgroundColor: "white",
      borderRadius: "[50%]",
      border: "[1px solid var(--colors-neutral-a60)]",
      transition: "[background-color 0.07s ease, border-color 0.07s ease]",
      // Zero-width strut: the radio's baseline is its label's, not the dot's bottom edge
      _before: { content: "'\\200B'", width: "0" },

      "&::after": {
        content: '""',
        borderRadius: "[50%]",
        backgroundColor: "[currentColor]",
        opacity: "[var(--radio-dot-opacity, 0)]",
        transition: "[opacity 0.07s ease]",
      },
      "input:checked ~ &": {
        "--radio-dot-opacity": "1",
      },
      "input:not(:checked) ~ &": {
        boxShadow: "[inset 0 1px 1px var(--colors-neutral-a30)]",
      },
      "input:focus-visible ~ &": {
        outline: "[1px solid var(--colors-neutral-s80)]",
      },
      "input:disabled ~ &": {
        backgroundColor: "neutral.a20",
        borderColor: "neutral.a45",
        boxShadow: "[none]",
      },
      "label:not(:has(input:disabled)):hover input:not(:checked) ~ &": {
        backgroundColor: "neutral.a25",
        borderColor: "neutral.a70",
      },
    },
    label: {
      alignSelf: "center",
    },
    input: srOnly,
  },
  variants: {
    size: {
      xxs: {
        root: { gap: "[6px]", textStyle: "xs", "--radio-size": "12px" },
        control: {
          "&::after": { width: "[5px]", height: "[5px]" },
        },
      },
      xs: {
        root: { gap: "[8px]", textStyle: "xs", "--radio-size": "14px" },
        control: {
          "&::after": { width: "[6px]", height: "[6px]" },
        },
      },
      sm: {
        root: { gap: "[8px]", textStyle: "sm", "--radio-size": "16px" },
        control: {
          "&::after": { width: "[7px]", height: "[7px]" },
        },
      },
      md: {
        root: { gap: "[10px]", textStyle: "base", "--radio-size": "18px" },
        control: {
          "&::after": { width: "[8px]", height: "[8px]" },
        },
      },
      lg: {
        root: { gap: "[12px]", textStyle: "lg", "--radio-size": "20px" },
        control: {
          "&::after": { width: "[9px]", height: "[9px]" },
        },
      },
    },
    tone: {
      neutral: {
        control: {
          "input:checked ~ &": {
            backgroundColor: "neutral.s120",
            borderColor: "neutral.s120",
          },
          "input:checked:disabled ~ &": {
            backgroundColor: "neutral.s90",
            borderColor: "neutral.s90",
          },
        },
      },
      brand: {
        control: {
          "input:checked ~ &": {
            backgroundColor: "blue.s85",
            borderColor: "blue.s85",
          },
          "input:checked:disabled ~ &": {
            backgroundColor: "blue.s55",
            borderColor: "blue.s55",
          },
        },
      },
      success: {
        control: {
          "input:checked ~ &": {
            backgroundColor: "green.s85",
            borderColor: "green.s85",
          },
          "input:checked:disabled ~ &": {
            backgroundColor: "green.s55",
            borderColor: "green.s55",
          },
        },
      },
    },
    invalid: {
      true: {
        control: {
          borderColor: "red.s70 !important",
          "input:not(:checked) ~ &": {
            boxShadow: "[inset 0px 1px 1px var(--colors-red-a30)]",
          },
          "input:focus-visible ~ &": {
            outline: "[1px solid var(--colors-red-s50)]",
          },
          "label:not(:has(input:disabled)):hover input:not(:checked) ~ &": {
            borderColor: "red.a60 !important",
          },
        },
      },
      false: {},
    },
    labelPlacement: {
      left: {
        root: { flexDirection: "row-reverse", justifyContent: "space-between" },
      },
      right: {},
    },
    labelAlign: {
      top: {
        root: { alignItems: "flex-start" },
        // Beside a wrapped label the box sits 1px below the first line's centre.
        firstLine: { alignSelf: "stretch", maxHeight: "[calc(1lh + 2px)]" },
      },
      center: {
        root: { alignItems: "center" },
      },
    },
  },
  defaultVariants: {
    size: "md",
    tone: "neutral",
    invalid: false,
    labelPlacement: "right",
    labelAlign: "top",
  },
});
