import { sva } from "@hashintel/ds-helpers/css";

export const styles = sva({
  slots: ["root", "control", "thumb", "label"],
  base: {
    root: {
      display: "inline-flex",
      width: "[fit-content]",
      alignItems: "center",
      cursor: "pointer",
      userSelect: "none",
      "&[data-disabled]": {
        opacity: "0.7",
        cursor: "unset",
      },
    },
    control: {
      position: "relative",
      display: "inline-flex",
      alignItems: "center",
      flexShrink: "0",
      // Zero-width strut: the toggle's baseline is its label's, not the thumb's bottom edge
      _before: { content: "'\\200B'", width: "0" },
      width: "var(--toggle-width)",
      height: "var(--toggle-height)",
      padding: "[calc(var(--toggle-padding) + 1px)]",
      borderRadius: "full",
      boxShadow:
        "[inset 0 2px 4px rgba(0, 0, 0, 0.03), inset 0 0 0 1px color-mix(in srgb, var(--colors-black), transparent 97.5%)]",
      outlineColor: "[color-mix(in srgb, {colors.black}, transparent 80%)]",
      transition:
        "[background-color 0.15s ease, outline 0.15s ease, box-shadow 0.15s ease]",
      "&:has(~ input:focus-visible)": {
        outline:
          "[2px solid color-mix(in srgb, var(--colors-black), transparent 80%)]",
        outlineOffset: "[2px]",
      },
      // On hover, subtly slide the thumb part-way towards the opposite state as
      // an affordance hinting that the toggle is interactive.
      "&[data-state='unchecked']:hover:not([data-disabled]) [data-part='thumb']":
        {
          transform:
            "[translateX(calc(var(--toggle-travel) * var(--toggle-hover-nudge)))]",
        },
      "&[data-state='checked']:hover:not([data-disabled]) [data-part='thumb']":
        {
          transform:
            "[translateX(calc(var(--toggle-travel) * (1 - var(--toggle-hover-nudge))))]",
        },
    },
    thumb: {
      "--toggle-travel":
        "[calc(var(--toggle-width) - var(--toggle-thumb-size) - var(--toggle-padding) * 2 - 2px)]",
      "--toggle-hover-nudge": "[0.07]",
      width: "var(--toggle-thumb-size)",
      height: "var(--toggle-thumb-size)",
      borderRadius: "full",
      backgroundColor: "white",
      boxShadow:
        "[0 1px 3px 0 rgba(0, 0, 0, 0.1), 0 1px 2px -1px rgba(0, 0, 0, 0.1)]",
      transition: "[transform 0.18s ease]",
      "&[data-state='checked']": {
        transform: "[translateX(var(--toggle-travel))]",
      },
      "&[data-disabled]": {
        backgroundColor: "neutral.s30 !important",
      },
      "&[data-disabled][data-state='unchecked']": {
        backgroundColor: "neutral.s20 !important",
        boxShadow:
          "[0 1px 3px 0 rgba(0, 0, 0, 0.15), 0 1px 2px -1px rgba(0, 0, 0, 0.15)]",
      },
    },
    label: {
      fontWeight: "medium",
      // An even line box, so the label centres on whole pixels beside the track
      lineHeight: "[round(1em, 2px)]",
      color: "fg.heading",

      "&[data-disabled]": {
        color: "neutral.s40",
      },
    },
  },
  variants: {
    size: {
      xxs: {
        control: {
          "--toggle-width": "[20px]",
          "--toggle-height": "[12px]",
          "--toggle-padding": "[2px]",
          "--toggle-thumb-size": "[7px]",
        },
        thumb: {
          boxShadow:
            "[0 0.5px 2.5px 0 rgba(0, 0, 0, 0.1), 0 0.5px 1.5px -1px rgba(0, 0, 0, 0.1)]",
        },
        root: { textStyle: "xs", gap: "[5px]" },
      },
      xs: {
        control: {
          "--toggle-width": "[24px]",
          "--toggle-height": "[14px]",
          "--toggle-padding": "[2px]",
          "--toggle-thumb-size": "[9px]",
        },
        root: { textStyle: "xs", gap: "[7px]" },
        thumb: {
          boxShadow:
            "[0 0.5px 2.5px 0 rgba(0, 0, 0, 0.1), 0 0.5px 1.5px -1px rgba(0, 0, 0, 0.1)]",
        },
      },
      sm: {
        control: {
          "--toggle-width": "[30px]",
          "--toggle-height": "[18px]",
          "--toggle-padding": "[2px]",
          "--toggle-thumb-size": "[12px]",
        },
        root: { textStyle: "sm", gap: "[8px]" },
      },
      md: {
        control: {
          "--toggle-width": "[38px]",
          "--toggle-height": "[22px]",
          "--toggle-padding": "[3px]",
          "--toggle-thumb-size": "[16px]",
        },
        root: { textStyle: "base", gap: "[10px]" },
      },
      lg: {
        control: {
          "--toggle-width": "[44px]",
          "--toggle-height": "[26px]",
          "--toggle-padding": "[4px]",
          "--toggle-thumb-size": "[18px]",
        },
        root: { textStyle: "lg", gap: "[11px]" },
      },
    },
    tone: {
      neutral: {
        control: {
          "&[data-state='checked']": {
            backgroundColor: "neutral.s80",
          },
          "&[data-state='checked']:hover:not([data-disabled])": {
            backgroundColor: "neutral.s70",
          },
          "&[data-disabled][data-state='checked']": {
            backgroundColor: "neutral.s40 !important",
          },
        },
      },
      brand: {
        control: {
          "&[data-state='checked']": {
            backgroundColor: "blue.s40",
          },
          "&[data-state='checked']:hover:not([data-disabled])": {
            backgroundColor: "blue.s30",
          },
          "&[data-disabled][data-state='checked']": {
            backgroundColor: "blue.s20 !important",
          },
        },
      },
      success: {
        control: {
          "&[data-state='checked']": {
            backgroundColor: "green.s40",
          },
          "&[data-state='checked']:hover:not([data-disabled])": {
            backgroundColor: "green.s30",
          },
          "&[data-disabled][data-state='checked']": {
            backgroundColor: "green.s20 !important",
          },
        },
      },
    },
    offTone: {
      neutral: {
        control: {
          "&[data-state='unchecked']": {
            backgroundColor: "neutral.s40",
          },
          "&[data-state='unchecked']:hover:not([data-disabled])": {
            backgroundColor: "neutral.s50",
          },
          "&[data-disabled][data-state='unchecked']": {
            backgroundColor: "neutral.s30 !important",
          },
        },
      },
      error: {
        control: {
          "&[data-state='unchecked']": {
            backgroundColor: "red.s30",
          },
          "&[data-state='unchecked']:hover:not([data-disabled])": {
            backgroundColor: "red.s40",
          },
          "&[data-disabled][data-state='unchecked']": {
            backgroundColor: "red.s20 !important",
          },
        },
      },
    },
    invalid: {
      true: {
        control: {
          boxShadow:
            "[0 0 0 1px var(--colors-red-s30), inset 0 2px 4px rgba(0, 0, 0, 0.03)]",
          "&::after": {
            content: '""',
            position: "absolute",
            inset: "0",
            borderRadius: "[inherit]",
            border: "[1px solid {colors.red.s30}]",
            pointerEvents: "none",
          },
        },
      },
      false: {},
    },
  },
  defaultVariants: {
    size: "md",
    tone: "neutral",
    offTone: "neutral",
    invalid: false,
  },
});
