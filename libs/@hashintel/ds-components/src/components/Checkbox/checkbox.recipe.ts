import { sva } from "@hashintel/ds-helpers/css";

export const styles = sva({
  slots: ["root", "firstLine", "control", "indicator", "label"],
  base: {
    root: {
      display: "inline-flex",
      verticalAlign: "middle",
      width: "[fit-content]",
      gap: "[6px]",
      // The box sits on one line of the label's text style; the root's own box hugs the box.
      marginBlock: "[calc((var(--checkbox-size) - 1lh) / 2)]",
      cursor: "pointer",
      "&[data-disabled]": {
        cursor: "unset",
        color: "neutral.s75",
      },
      "&[data-focus-visible] [data-part='control']": {
        outline: "[1px solid var(--colors-neutral-s80)]",
      },
      "&:hover:not([data-disabled]) [data-part='control'][data-state='unchecked']":
        {
          backgroundColor: "neutral.a20",
          borderColor: "neutral.a70",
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
      width: "var(--checkbox-size)",
      height: "var(--checkbox-size)",
      marginBlock: "[calc((1lh - var(--checkbox-size)) / 2)]",
      color: "neutral.s00",
      backgroundColor: "white",
      borderRadius: "sm",
      border: "[1px solid var(--colors-neutral-a60)]",
      transition: "[background-color 0.07s ease, border-color 0.07s ease]",
      // Zero-width strut: the checkbox's baseline is its label's, not the tick's bottom edge
      _before: { content: "'\\200B'", width: "0" },
      "&[data-state='unchecked']": {
        boxShadow: "[inset 0 1px 1px var(--colors-neutral-a30)]",
      },
      "&[data-disabled]": {
        backgroundColor: "neutral.a20",
        borderColor: "neutral.a45",
        boxShadow: "[none]",
      },
    },
    label: {
      alignSelf: "center",
    },
  },
  variants: {
    size: {
      xxs: {
        root: { gap: "[6px]", textStyle: "xs", "--checkbox-size": "12px" },
        indicator: { width: "[9px]", height: "[9px]" },
      },
      xs: {
        root: { gap: "[8px]", textStyle: "xs", "--checkbox-size": "14px" },
        indicator: { width: "[10px]", height: "[10px]" },
      },
      sm: {
        root: { gap: "[8px]", textStyle: "sm", "--checkbox-size": "16px" },
        indicator: { width: "[11px]", height: "[11px]" },
      },
      md: {
        root: { gap: "[10px]", textStyle: "base", "--checkbox-size": "18px" },
        indicator: { width: "[12px]", height: "[12px]" },
      },
      lg: {
        root: { gap: "[12px]", textStyle: "lg", "--checkbox-size": "20px" },
        indicator: { width: "[14px]", height: "[14px]" },
      },
    },
    tone: {
      neutral: {
        control: {
          "&[data-state='checked'], &[data-state='indeterminate']": {
            backgroundColor: "neutral.s120",
            borderColor: "neutral.s120",
          },
          "&[data-disabled][data-state='checked'], &[data-disabled][data-state='indeterminate']":
            {
              backgroundColor: "neutral.s90 !important",
              borderColor: "neutral.s90 !important",
            },
        },
        root: {
          "&:hover:not([data-disabled]) [data-part='control'][data-state='checked'], &:hover:not([data-disabled]) [data-part='control'][data-state='indeterminate']":
            {
              backgroundColor: "neutral.s110",
              borderColor: "neutral.s110",
            },
        },
      },
      brand: {
        control: {
          "&[data-state='checked'], &[data-state='indeterminate']": {
            backgroundColor: "blue.s85",
            borderColor: "blue.s85",
          },
          "&[data-disabled][data-state='checked'], &[data-disabled][data-state='indeterminate']":
            {
              backgroundColor: "blue.s55 !important",
              borderColor: "blue.s55 !important",
            },
        },
        root: {
          "&:hover:not([data-disabled]) [data-part='control'][data-state='checked'], &:hover:not([data-disabled]) [data-part='control'][data-state='indeterminate']":
            {
              backgroundColor: "blue.s75",
              borderColor: "blue.s75",
            },
        },
      },
      success: {
        control: {
          "&[data-state='checked'], &[data-state='indeterminate']": {
            backgroundColor: "green.s85",
            borderColor: "green.s85",
          },
          "&[data-disabled][data-state='checked'], &[data-disabled][data-state='indeterminate']":
            {
              backgroundColor: "green.s55 !important",
              borderColor: "green.s55 !important",
            },
        },
        root: {
          "&:hover:not([data-disabled]) [data-part='control'][data-state='checked'], &:hover:not([data-disabled]) [data-part='control'][data-state='indeterminate']":
            {
              backgroundColor: "green.s70",
              borderColor: "green.s70",
            },
        },
      },
    },
    invalid: {
      true: {
        root: {
          "&[data-focus-visible] [data-part='control']": {
            outline: "[1px solid var(--colors-red-s50)]",
          },
          "&:hover:not([data-disabled]) [data-part='control'][data-state='unchecked']":
            {
              borderColor: "red.a60 !important",
            },
        },
        control: {
          borderColor: "red.s70 !important",
          "&[data-state='unchecked']": {
            boxShadow: "[inset 0px 1px 1px var(--colors-red-a30)]",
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
    // Vertical alignment of the box against the label, relevant when the label
    // wraps over multiple lines: "top" aligns the box with the first line.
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
