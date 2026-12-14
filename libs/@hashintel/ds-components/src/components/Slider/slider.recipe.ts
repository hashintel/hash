import { sva } from "@hashintel/ds-helpers/css";

import { formWidths } from "../../util/form-width.recipe";

import type { FormInputSize } from "../../util/form-shared";

export const thumbSizes: Record<FormInputSize, number> = {
  xxs: 12,
  xs: 13,
  sm: 16,
  md: 19,
  lg: 22,
};

export const dotThumbSizes: Record<FormInputSize, number> = {
  ...thumbSizes,
  sm: 15,
  md: 17,
  lg: 20,
};

// Holds the preset against flex siblings but yields to narrower containers.
const presetWidth = {
  minWidth: "[max(var(--form-min-width), min(var(--form-width), 100%))]",
} as const;

const endLabel = {
  display: "flex",
  alignItems: "center",
  maxWidth: "[100%]",
  fontVariantNumeric: "tabular-nums",
  whiteSpace: "nowrap",
  // Text only: an icon keeps the flex centring
  "&:not(:has(*))": {
    display: "block",
    overflow: "hidden",
    textOverflow: "ellipsis",
  },
  "[data-disabled] > &": {
    color: "fg.body.disabled",
  },
} as const;

export const styles = sva({
  slots: [
    "root",
    "minLabel",
    "maxLabel",
    "control",
    "track",
    "range",
    "tick",
    "thumb",
    "thumbLabel",
    "markLabels",
    "markLabel",
  ],
  base: {
    root: {
      ...formWidths.base,
      "--slider-thumb-grow": "1.1",
      display: "grid",
      width: "var(--form-width)",
      minWidth: "[min(var(--form-min-width), 100%)]",
      maxWidth: "[100%]",
      "&[data-orientation=vertical]": {
        display: "inline-grid",
        gridTemplateColumns: "[auto auto]",
        gridTemplateRows: "[auto minmax(0, 1fr) auto]",
        gridTemplateAreas: '"max-label ." "control marks" "min-label ."',
        justifyItems: "center",
        width: "[auto]",
        minWidth: "[0]",
        height: "[100%]",
        minHeight: "var(--form-min-width)",
      },
    },
    minLabel: {
      ...endLabel,
      gridArea: "min-label",
      "[data-orientation=vertical] > &": {
        marginTop: "var(--slider-inline-gap)",
      },
    },
    maxLabel: {
      ...endLabel,
      gridArea: "max-label",
      "[data-orientation=vertical] > &": {
        marginBottom: "var(--slider-inline-gap)",
      },
    },
    control: {
      gridArea: "control",
      display: "flex",
      alignItems: "center",
      cursor: "pointer",
      "&[data-orientation=horizontal]": {
        height: "var(--slider-thumb-height)",
      },
      "&[data-orientation=vertical]": {
        flexDirection: "column",
        width: "var(--slider-thumb-width)",
      },
      "&[data-disabled]": {
        cursor: "unset",
      },
    },
    track: {
      flex: "1",
      borderRadius: "full",
      backgroundColor: "neutral.a30",
      overflow: "hidden",
      "&[data-orientation=horizontal]": {
        height: "var(--slider-track-size)",
      },
      "&[data-orientation=vertical]": {
        width: "var(--slider-track-size)",
      },
      "&[data-disabled]": {
        backgroundColor: "neutral.a20",
      },
    },
    range: {
      "&[data-orientation=horizontal]": {
        insetBlock: "0",
      },
      "&[data-orientation=vertical]": {
        insetInline: "0",
      },
    },
    tick: {
      width: "[2px]",
      height: "[2px]",
      borderRadius: "full",
      backgroundColor: "neutral.s60",
      "&[data-filled]": {
        backgroundColor: "white",
      },
      "&[data-disabled]:not([data-filled])": {
        backgroundColor: "neutral.s40",
      },
    },
    thumb: {
      appearance: "none",
      boxSizing: "border-box",
      width: "var(--slider-thumb-width)",
      height: "var(--slider-thumb-height)",
      padding: "0",
      font: "inherit",
      cursor: "inherit",
      borderRadius: "full",
      border: "[1px solid {colors.neutral.s50}]",
      backgroundColor: "white",
      outline: "none",
      transition:
        "[border-color 0.15s ease, scale 0.1s cubic-bezier(0.4, 0, 1, 1)]",
      "&[data-orientation=horizontal]": {
        top: "0",
      },
      "&[data-orientation=vertical]": {
        left: "0",
      },
      "&:hover:not([data-disabled]):not([data-dragging])": {
        borderColor: "neutral.s60",
      },
      "&[data-dragging]": {
        zIndex: "[1]",
        borderColor: "neutral.s60",
        scale: "var(--slider-thumb-grow)",
        transition:
          "[border-color 0.15s ease, scale 0.2s cubic-bezier(0.05, 0, 0, 1)]",
      },
      "&:focus-visible:not([data-pointer-focus])": {
        zIndex: "[1]",
        outline:
          "[2px solid color-mix(in srgb, {colors.black}, transparent 60%)]",
        // Panda's `outline: none` carries a 2px offset
        outlineOffset: "0",
      },
      // No hover on one thumb while the other is dragged across it
      "&[data-sibling-dragging]": {
        pointerEvents: "none",
        transition: "[none]",
      },
      // A drag passing from one thumb to the other changes hands at once
      "&[data-dragging][data-handed-over]": {
        transition: "[none]",
      },
      "&[data-disabled]": {
        borderColor: "neutral.s40",
        backgroundColor: "neutral.s15",
      },
    },
    thumbLabel: {
      position: "absolute",
      paddingX: "1.5",
      paddingY: "1",
      borderRadius: "md",
      backgroundColor: "neutral.s90",
      color: "white",
      fontVariantNumeric: "tabular-nums",
      whiteSpace: "nowrap",
      pointerEvents: "none",
      transition:
        "[opacity 0.15s ease, scale 0.1s cubic-bezier(0.4, 0, 1, 1), bottom 0.1s cubic-bezier(0.4, 0, 1, 1), right 0.1s cubic-bezier(0.4, 0, 1, 1)]",
      "[data-disabled] > &": {
        backgroundColor: "neutral.s80",
      },
      // Undoes the dragged thumb's growth, so the label keeps its size and gap
      "[data-dragging] > &": {
        scale: "[calc(1 / var(--slider-thumb-grow))]",
        transition:
          "[opacity 0.15s ease, scale 0.2s cubic-bezier(0.05, 0, 0, 1), bottom 0.2s cubic-bezier(0.05, 0, 0, 1), right 0.2s cubic-bezier(0.05, 0, 0, 1)]",
      },
      "[data-sibling-dragging] > &": {
        transition: "[none]",
      },
      "[data-dragging][data-handed-over] > &": {
        transition: "[none]",
      },
      "[data-orientation=horizontal] > &": {
        bottom: "[calc(100% + 6px)]",
        left: "[50%]",
        translate: "[-50% 0]",
        transformOrigin: "bottom",
      },
      "[data-orientation=horizontal][data-dragging] > &": {
        bottom: "[calc(100% + 6px / var(--slider-thumb-grow))]",
      },
      "[data-orientation=vertical] > &": {
        top: "[50%]",
        right: "[calc(100% + 6px)]",
        translate: "[0 -50%]",
        transformOrigin: "right",
      },
      "[data-orientation=vertical][data-dragging] > &": {
        right: "[calc(100% + 6px / var(--slider-thumb-grow))]",
      },
    },
    markLabels: {
      gridArea: "marks",
      color: "fg.muted",
      fontWeight: "normal",
      "&[data-orientation=horizontal]": {
        height: "[1lh]",
        marginTop: "var(--slider-mark-gap)",
      },
      "&[data-orientation=vertical]": {
        display: "grid",
        marginLeft: "var(--slider-inline-gap)",
      },
    },
    markLabel: {
      whiteSpace: "nowrap",
      "&[data-disabled]": {
        color: "fg.muted.disabled",
      },
      "&[data-orientation=vertical]": {
        gridArea: "[1 / 1]",
        alignSelf: "end",
        position: "relative !important",
      },
      "&[data-orientation=horizontal][data-edge=start]": {
        transform: "[translateX(calc(50% - var(--slider-thumb-width) / 2))]",
      },
      "&[data-orientation=horizontal][data-edge=end]": {
        transform: "[translateX(calc(var(--slider-thumb-width) / 2 - 50%))]",
      },
      "&[data-orientation=horizontal][data-edge=start][dir=rtl]": {
        transform: "[translateX(calc(var(--slider-thumb-width) / 2 - 50%))]",
      },
      "&[data-orientation=horizontal][data-edge=end][dir=rtl]": {
        transform: "[translateX(calc(50% - var(--slider-thumb-width) / 2))]",
      },
    },
  },
  variants: {
    size: {
      xxs: {
        root: {
          "--slider-track-size": "[2px]",
          "--slider-label-gap": "[4px]",
          "--slider-mark-gap": "[4px]",
          "--slider-inline-gap": "[6px]",
          textStyle: "xxs",
        },
        markLabels: { textStyle: "xxs" },
        thumbLabel: { textStyle: "xxs" },
      },
      xs: {
        root: {
          "--slider-track-size": "[3px]",
          "--slider-label-gap": "[5px]",
          "--slider-mark-gap": "[5px]",
          "--slider-inline-gap": "[8px]",
          textStyle: "xs",
        },
        markLabels: { textStyle: "xxs" },
        thumbLabel: { textStyle: "xs" },
      },
      sm: {
        root: {
          "--slider-track-size": "[4px]",
          "--slider-label-gap": "[5px]",
          "--slider-mark-gap": "[4px]",
          "--slider-inline-gap": "[8px]",
          textStyle: "sm",
        },
        markLabels: { textStyle: "xs" },
        thumbLabel: { textStyle: "xs" },
      },
      md: {
        root: {
          "--slider-track-size": "[5px]",
          "--slider-label-gap": "[6px]",
          "--slider-mark-gap": "[5px]",
          "--slider-inline-gap": "[10px]",
          textStyle: "sm",
        },
        markLabels: { textStyle: "xs" },
        thumbLabel: { textStyle: "xs" },
      },
      lg: {
        root: {
          "--slider-track-size": "[6px]",
          "--slider-label-gap": "[6px]",
          "--slider-mark-gap": "[5px]",
          "--slider-inline-gap": "[12px]",
          textStyle: "base",
        },
        markLabels: { textStyle: "sm" },
        thumbLabel: { textStyle: "sm" },
      },
    },
    type: {
      bar: {},
      range: {},
      dot: {
        thumb: { border: "none" },
      },
    },
    tone: {
      neutral: {
        range: {
          backgroundColor: "neutral.s80",
          "&[data-disabled]": { backgroundColor: "neutral.s40" },
        },
      },
      brand: {
        range: {
          backgroundColor: "blue.s40",
          "&[data-disabled]": { backgroundColor: "blue.s20" },
        },
        thumb: {
          borderColor: "blue.s30",
          "&:hover:not([data-disabled]):not([data-dragging])": {
            borderColor: "blue.s50",
          },
          "&[data-dragging]": { borderColor: "blue.s50" },
          "&:focus-visible:not([data-pointer-focus])": {
            outline: "[2px solid {colors.blue.a40}]",
          },
          "&[data-disabled]": { borderColor: "blue.s20" },
        },
      },
      success: {
        range: {
          backgroundColor: "green.s40",
          "&[data-disabled]": { backgroundColor: "green.s20" },
        },
        thumb: {
          borderColor: "green.s30",
          "&:hover:not([data-disabled]):not([data-dragging])": {
            borderColor: "green.s50",
          },
          "&[data-dragging]": { borderColor: "green.s50" },
          "&:focus-visible:not([data-pointer-focus])": {
            outline: "[2px solid {colors.green.a40}]",
          },
          "&[data-disabled]": { borderColor: "green.s20" },
        },
      },
    },
    width: {
      xs: { root: { ...presetWidth, ...formWidths.variants.widths.xs } },
      sm: { root: { ...presetWidth, ...formWidths.variants.widths.sm } },
      md: { root: { ...presetWidth, ...formWidths.variants.widths.md } },
      lg: { root: { ...presetWidth, ...formWidths.variants.widths.lg } },
      fullWidth: { root: { ...formWidths.variants.widths.fullWidth } },
    },
    labelPosition: {
      top: {
        root: {
          "&[data-orientation=horizontal]": {
            gridTemplateColumns: "[minmax(0, auto) minmax(0, auto)]",
            gridTemplateAreas:
              '"min-label max-label" "control control" "marks marks"',
            columnGap: "[calc(var(--slider-inline-gap) * 4)]",
          },
        },
        minLabel: {
          "[data-orientation=horizontal] > &": {
            justifySelf: "start",
            alignSelf: "end",
            minHeight: "[1lh]",
            marginBottom: "var(--slider-label-gap)",
          },
        },
        maxLabel: {
          "[data-orientation=horizontal] > &": {
            justifySelf: "end",
            alignSelf: "end",
            minHeight: "[1lh]",
            marginBottom: "var(--slider-label-gap)",
          },
        },
      },
      inline: {
        root: {
          "&[data-orientation=horizontal]": {
            gridTemplateColumns:
              "[minmax(0, auto) minmax(33%, 1fr) minmax(0, auto)]",
            gridTemplateAreas: '"min-label control max-label" ". marks ."',
            alignItems: "center",
          },
        },
        minLabel: {
          "[data-orientation=horizontal] > &": {
            marginInlineEnd: "var(--slider-inline-gap)",
          },
        },
        maxLabel: {
          "[data-orientation=horizontal] > &": {
            marginInlineStart: "var(--slider-inline-gap)",
          },
        },
      },
    },
    showThumbLabel: {
      always: {},
      onDrag: {
        thumbLabel: {
          opacity: "0",
          "[data-dragging] > &": { opacity: "1" },
          ":focus-visible:not([data-pointer-focus]) > &": { opacity: "1" },
        },
      },
    },
    invalid: {
      true: {
        range: {
          backgroundColor: "red.s50",
          "&[data-disabled]": { backgroundColor: "red.s20" },
        },
        thumb: {
          borderColor: "red.s30",
          "&:hover:not([data-disabled]):not([data-dragging])": {
            borderColor: "red.s50",
          },
          "&[data-dragging]": { borderColor: "red.s50" },
          "&:focus-visible:not([data-pointer-focus])": {
            outline: "[2px solid {colors.red.a40}]",
          },
          "&[data-disabled]": { borderColor: "red.s20" },
        },
      },
      false: {},
    },
  },
  compoundVariants: [
    {
      type: "dot",
      tone: "neutral",
      css: {
        thumb: {
          backgroundColor: "neutral.s80",
          "&:hover:not([data-disabled]):not([data-dragging])": {
            backgroundColor: "black",
          },
          "&[data-dragging]": { backgroundColor: "black" },
          "&[data-disabled]": { backgroundColor: "neutral.s40" },
        },
      },
    },
    {
      type: "dot",
      tone: "brand",
      css: {
        thumb: {
          backgroundColor: "blue.s40",
          "&:hover:not([data-disabled]):not([data-dragging])": {
            backgroundColor: "blue.s50",
          },
          "&[data-dragging]": { backgroundColor: "blue.s50" },
          "&[data-disabled]": { backgroundColor: "blue.s20" },
        },
      },
    },
    {
      type: "dot",
      tone: "success",
      css: {
        thumb: {
          backgroundColor: "green.s40",
          "&:hover:not([data-disabled]):not([data-dragging])": {
            backgroundColor: "green.s50",
          },
          "&[data-dragging]": { backgroundColor: "green.s50" },
          "&[data-disabled]": { backgroundColor: "green.s20" },
        },
      },
    },
    {
      type: "dot",
      invalid: true,
      css: {
        thumb: {
          backgroundColor: "red.s50",
          "&:hover:not([data-disabled]):not([data-dragging])": {
            backgroundColor: "red.s60",
          },
          "&[data-dragging]": { backgroundColor: "red.s60" },
          "&[data-disabled]": { backgroundColor: "red.s20" },
        },
      },
    },
  ],
  defaultVariants: {
    type: "bar",
    size: "md",
    tone: "neutral",
    width: "fullWidth",
    labelPosition: "top",
    invalid: false,
  },
});
