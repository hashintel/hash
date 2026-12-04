import { sva } from "@hashintel/ds-helpers/css";

export const styles = sva({
  slots: ["root", "control", "indicator", "label"],
  base: {
    root: {
      display: "inline-flex",
      verticalAlign: "middle",
      width: "[fit-content]",
      gap: "[6px]",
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
    control: {
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      flexShrink: "0",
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
        root: { gap: "[6px]", textStyle: "xs", marginBlock: "[-1.5px]" },
        control: { width: "[12px]", height: "[12px]", marginBlock: "[1.5px]" },
        indicator: { width: "[9px]", height: "[9px]" },
      },
      xs: {
        root: { gap: "[8px]", textStyle: "xs", marginBlock: "[-1.5px]" },
        control: { width: "[14px]", height: "[14px]", marginBlock: "[1.5px]" },
        indicator: { width: "[10px]", height: "[10px]" },
      },
      sm: {
        root: { gap: "[8px]", textStyle: "sm", marginBlock: "[-1.5px]" },
        control: { width: "[16px]", height: "[16px]", marginBlock: "[1.5px]" },
        indicator: { width: "[11px]", height: "[11px]" },
      },
      md: {
        root: { gap: "[10px]", textStyle: "base", marginBlock: "[-2px]" },
        control: { width: "[18px]", height: "[18px]", marginBlock: "[2px]" },
        indicator: { width: "[12px]", height: "[12px]" },
      },
      lg: {
        root: { gap: "[12px]", textStyle: "lg", marginBlock: "[-2px]" },
        control: { width: "[20px]", height: "[20px]", marginBlock: "[2px]" },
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
