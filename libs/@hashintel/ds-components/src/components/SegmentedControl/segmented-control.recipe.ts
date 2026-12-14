import { sva } from "@hashintel/ds-helpers/css";

import { formColors } from "../../util/form-color.recipe";
import { formSizes } from "../../util/form-size.recipe";

export const styles = sva({
  slots: [
    "root",
    "item",
    "iconOnlyItem",
    "itemText",
    "icon",
    "indicator",
    "tooltipTrigger",
  ],
  base: {
    root: {
      ...formColors.base,
      "--sc-item-radius": "[calc(var(--sc-radius) - 2px)]",
      // Default-variant active-pill "raise": the pill overhangs its item box on
      // every side by --sc-raise. Constant across sizes.
      "--sc-raise": "[2px]",
      // The shared form padding and border, less the track's own 2px padding, so
      // the control is as tall as the other form controls of its size.
      // Rounded to half a pixel so the item box is integer-sized. zag drives the
      // active pill from the item's integer offsetWidth/offsetHeight; if the item
      // box were fractional the pill's overhanging edges would land off the item
      // by the fractional remainder, and since that remainder differs per content
      // type (text vs icon vs ellipsized) the gaps would drift between examples.
      // Integer item boxes also make every stacked offsetTop exact in the
      // vertical layout, keeping the last item's bottom gap consistent.
      "--sc-item-py":
        "[round(var(--form-padding-y) + var(--form-border-width) - 2px, 0.5px)]",
      "--sc-item-height":
        "[calc(round(var(--form-line-height) * var(--leading-factor, 1), 2px) + var(--sc-item-py) * 2)]",
      "--sc-frost-bg": "[25.5]",
      _dark: {
        "--sc-frost-bg": "[0]",
      },
      position: "relative",
      isolation: "isolate",
      display: "inline-flex",
      width: "[fit-content]",
      padding: "[2px]",
      gap: "[2px]",
      boxShadow:
        "[inset 0 0 0 var(--form-border-width) rgb(from var(--form-border-color) calc((r - var(--sc-frost-bg)) / 0.9) calc((g - var(--sc-frost-bg)) / 0.9) calc((b - var(--sc-frost-bg)) / 0.9) / 0.9)]",
      borderRadius: "[var(--sc-radius)]",
      backgroundColor:
        "[rgb(from {colors.neutral.s20} calc((r - var(--sc-frost-bg)) / 0.9) calc((g - var(--sc-frost-bg)) / 0.9) calc((b - var(--sc-frost-bg)) / 0.9) / 0.9)]",
      userSelect: "none",
      "&[data-disabled]": {
        backgroundColor:
          "[rgb(from {colors.neutral.s15} calc((r - var(--sc-frost-bg)) / 0.9) calc((g - var(--sc-frost-bg)) / 0.9) calc((b - var(--sc-frost-bg)) / 0.9) / 0.9)]",
        boxShadow:
          "[inset 0 0 0 1px rgb(from {colors.neutral.s20} calc((r - var(--sc-frost-bg)) / 0.9) calc((g - var(--sc-frost-bg)) / 0.9) calc((b - var(--sc-frost-bg)) / 0.9) / 0.9)]",
      },
    },
    item: {
      position: "relative",
      // Deliberately no z-index: the item must NOT form a stacking context, so
      // its ::before hover fill (z-index -1) can drop *below* the active pill
      // (indicator, z-index 0) and the track's rail shadow rather than painting
      // over their borders. Item content (text/icon) still sits above the pill
      // via DOM order — the indicator is rendered before the items, so these
      // same-level positioned siblings paint on top of it.
      display: "inline-flex",
      flexGrow: "1",
      // Allow segments to shrink below their content (labels ellipsize) when
      // the control is width-constrained; icon-only segments override the var
      // to stay square.
      minWidth: "[var(--sc-item-min-w, 0px)]",
      alignItems: "center",
      justifyContent: "center",
      gap: "1",
      paddingX: "[var(--sc-item-px, 6px)]",
      paddingY: "var(--sc-item-py)",
      // Set here rather than inherited: a tooltip trigger around the item zeroes line-height
      lineHeight:
        "[round(var(--form-line-height) * var(--leading-factor, 1), 2px)]",
      borderRadius: "[var(--sc-item-radius)]",
      fontWeight: "medium",
      whiteSpace: "nowrap",
      color: "fg.subtle",
      cursor: "pointer",
      transition: "[color var(--form-transition)]",
      // Hover fill on a pseudo pinned to the item box, one layer below the pill
      // (see the no-z-index note above). The item element itself only carries
      // text colour; the fill fades in here.
      "&::before": {
        content: "''",
        position: "absolute",
        inset: "[1.5px]",
        zIndex: "[-1]",
        borderRadius: "[calc(var(--sc-item-radius) - 1.5px)]",
        transition: "[background-color var(--form-transition)]",
        pointerEvents: "none",
      },
      // Zero-width strut, ordered first: the baseline stays on the label, not an icon's bottom edge
      "&::after": {
        content: "'\\200B'",
        order: "-1",
        width: "0",
        marginRight: "-1",
      },
      "&[data-state='unchecked']:hover:not([data-disabled])": {
        color: "fg.muted.hover",
        "&::before": {
          backgroundColor:
            "[rgb(from {colors.neutral.s25} calc((r - var(--sc-frost-bg)) / 0.9) calc((g - var(--sc-frost-bg)) / 0.9) calc((b - var(--sc-frost-bg)) / 0.9) / 0.9)]",
        },
      },
      "&[data-state='checked']": {
        color: "fg.heading",
      },
      "&[data-disabled]": {
        cursor: "unset",
        color: "fg.subtle.disabled",
      },
      "&[data-disabled][data-state='checked']": {
        color: "fg.body.disabled",
      },
      "&[data-focus-visible]": {
        outline:
          "[var(--form-focus-ring-width) solid var(--form-focus-ring-color)]",
        outlineOffset: "[1px]",
      },
    },
    iconOnlyItem: {
      "--sc-item-px": "[0px]",
      "--sc-item-min-w": "var(--sc-item-height)",
    },
    itemText: {
      display: "block",
      minWidth: "0",
      overflow: "hidden",
      textOverflow: "ellipsis",
      paddingX: "0.5",
    },
    icon: {},
    indicator: {
      "--transition-duration": "[180ms]",
      "--transition-timing-function": "[cubic-bezier(0.2, 0, 0, 1)]",
      position: "absolute",
      // border-box so the pill's own border doesn't inflate the item-sized
      // width/height Ark provides (there is no preflight border-box reset).
      boxSizing: "border-box",
      left: "var(--left)",
      top: "var(--top)",
      width: "var(--width)",
      height: "var(--height)",
      zIndex: "[0]",
      borderRadius: "[var(--sc-radius)]",
      backgroundColor: "neutral.s05",
      border:
        "[1px solid rgb(from {colors.neutral.s60} calc((r - var(--sc-frost-bg)) / 0.9) calc((g - var(--sc-frost-bg)) / 0.9) calc((b - var(--sc-frost-bg)) / 0.9) / 0.9)]",
      "&[data-disabled]": {
        border:
          "[1px solid rgb(from {colors.neutral.s40} calc((r - var(--sc-frost-bg)) / 0.9) calc((g - var(--sc-frost-bg)) / 0.9) calc((b - var(--sc-frost-bg)) / 0.9) / 0.9)]",
      },
    },
    tooltipTrigger: {
      display: "flex",
      flexGrow: "1",
      minWidth: "0",
      "& > *": {
        flexGrow: "1",
      },
    },
  },
  variants: {
    size: {
      // --sc-item-px scales with the size ladder (Button uses 8/8/8/12/16;
      // segments run slightly tighter since they sit inside the 2px track and
      // labels carry their own 2px). Icon-only segments zero it out on the
      // item itself, which beats this inherited value, so they stay square.
      xxs: {
        root: {
          ...formSizes.variants.sizes.xxs,
          "--sc-radius": "radii.md",
          "--sc-item-px": "[6px]",
        },
      },
      xs: {
        root: {
          ...formSizes.variants.sizes.xs,
          "--sc-radius": "radii.md",
          "--sc-item-px": "[8px]",
        },
      },
      sm: {
        root: {
          ...formSizes.variants.sizes.sm,
          "--sc-radius": "radii.md",
          "--sc-item-px": "[8px]",
        },
      },
      md: {
        root: {
          ...formSizes.variants.sizes.md,
          "--sc-radius": "radii.lg",
          "--sc-item-px": "[10px]",
        },
      },
      lg: {
        root: {
          ...formSizes.variants.sizes.lg,
          "--sc-radius": "radii.lg",
          "--sc-item-px": "[12px]",
        },
        // Same clamp as Button: the md icon step (24px) reads oversized.
        icon: { "&&": { "--icon-size": "20px" } },
      },
    },
    layout: {
      horizontal: {},
      vertical: {
        root: {
          flexDirection: "column",
        },
      },
    },
    variant: {
      default: {
        indicator: {
          marginTop: "[calc(-1 * var(--sc-raise))]",
          marginLeft: "[calc(-1 * var(--sc-raise))]",
          width: "[calc(var(--width) + 2 * var(--sc-raise))]",
          height: "[calc(var(--height) + 2 * var(--sc-raise))]",
        },
      },
      embossed: {
        root: {
          backgroundColor:
            "[color-mix(in srgb, {colors.neutral.s10} 15%, transparent)]",
          boxShadow:
            "[inset 0 1px 2.5px {colors.neutral.a50}, inset 0 0 1px {colors.neutral.a45}]",
          "&[data-disabled]": {
            backgroundColor: "[transparent]",
            boxShadow:
              "[inset 0 1px 2.5px {colors.neutral.a30}, inset 0 0 1px {colors.neutral.a25}]",
          },
        },
        // The embossed track is a deeper recess than default's, so the selected
        // pill gets a subtle elevation to read as raised out of the well rather
        // than sitting flat in it: a soft drop shadow plus a faint top highlight
        // (light from above). Kept deliberately gentle. Black/white alphas here
        // are true shadows and must NOT take the frost treatment.
        indicator: {
          marginTop: "[-2px]",
          marginLeft: "[-2px]",
          width: "[calc(var(--width) + 4px)]",
          height: "[calc(var(--height) + 4px)]",
          boxShadow:
            "[0 1px 2px -1px rgba(0, 0, 0, 0.075), 0 1px 1px -1px rgba(0, 0, 0, 0.05), inset 0 1px 0 rgba(255, 255, 255, 0.3)]",
          _dark: {
            boxShadow:
              "[0 1px 1px rgba(0, 0, 0, 0.2), inset 0 1px 0 rgba(255, 255, 255, 0.1)]",
          },
          "&[data-disabled]": {
            boxShadow: "[none]",
          },
        },
      },
    },
  },
  compoundVariants: [
    {
      // Vertical + default: the cross axis is now width, and the items differ in
      // width by content (full-width text vs square icons), so the rounded
      // --width would give them mismatched right gaps. Span the pill between
      // track-relative left/right insets instead — independent of the item's
      // measured width — each overhanging the item box by --sc-raise so the
      // left/right gaps are exact, symmetric, and identical for every content
      // type. (The main axis, height, still comes from the base default; it's
      // exact now that the item box is integer.)
      variant: "default",
      layout: "vertical",
      css: {
        indicator: {
          marginLeft: "[0px]",
          left: "[calc(var(--left) - var(--sc-raise))]",
          right: "[calc(2px - var(--sc-raise))]",
          width: "[auto]",
        },
      },
    },
    {
      // Embossed vertical: the cross axis is width, which differs by content
      // (full-width text vs square icons), so span the pill between rail-relative
      // left/right insets instead of the measured --width. Both sit flush to the
      // rail (0), removing the cross-axis gap for every content type; the base
      // embossed margins/height handle the main axis. marginLeft is zeroed so it
      // doesn't fight the explicit left inset.
      variant: "embossed",
      layout: "vertical",
      css: {
        indicator: {
          marginLeft: "[0px]",
          left: "[0px]",
          right: "[0px]",
          width: "[auto]",
        },
      },
    },
    {
      variant: "embossed",
      size: ["xxs", "xs"],
      css: {
        root: {
          boxShadow:
            "[inset 0 1px 2px {colors.neutral.a50}, inset 0 0 1px {colors.neutral.a45}]",
          "&[data-disabled]": {
            boxShadow:
              "[inset 0 1px 2px {colors.neutral.a30}, inset 0 0 1px {colors.neutral.a25}]",
          },
        },
      },
    },
  ],
  defaultVariants: {
    size: "md",
    layout: "horizontal",
    variant: "default",
  },
});
