import { sva } from "@hashintel/ds-helpers/css";

import { formSizes } from "../../util/form-size.recipe";

export const styles = sva({
  slots: [
    "root",
    "list",
    "item",
    "link",
    "label",
    "custom",
    "icon",
    "dropdownIcon",
    "separator",
    "ellipsisTrigger",
    "tooltipWrapper",
    "measure",
  ],
  base: {
    root: {
      display: "flex",
      alignItems: "center",
      position: "relative",
      "--breadcrumbs-gutter": "10px",
      // A crumb's hover pill is as tall as a button or input of the same
      // size: the form size's line height, with its padding and border width
      // above and below.
      "--breadcrumbs-pill-inset":
        "calc(var(--form-padding-y) + var(--form-border-width))",
      "--breadcrumbs-pill-height":
        "calc(round(var(--form-line-height) * var(--leading-factor, 1), 2px) + 2 * var(--breadcrumbs-pill-inset))",
      width: "[calc(100% + 2 * var(--breadcrumbs-gutter))]",
      minWidth: "0",
      maxWidth: "[calc(100% + 2 * var(--breadcrumbs-gutter))]",
      padding: "[var(--breadcrumbs-gutter)]",
      margin: "[calc(-1 * var(--breadcrumbs-gutter))]",
      overflow: "hidden",
    },
    list: {
      display: "flex",
      alignItems: "center",
      minWidth: "0",
      maxWidth: "full",
      listStyle: "none",
    },
    item: {
      display: "inline-flex",
      alignItems: "center",
      minWidth: "0",
      flexShrink: "0",
      color: "neutral.s105",
      fontWeight: "[450]",
      // Zero-width strut: the trail's baseline stays on its text, not an icon's bottom edge
      _before: { content: "'\\200B'", width: "0" },
      "&[data-current]": {
        // Only the current page truncates; ancestors stay whole.
        minWidth: "0",
        flexShrink: "1",
      },
    },
    link: {
      display: "inline-flex",
      alignItems: "center",
      minWidth: "0",
      font: "[inherit]",
      // Pin the form size's line-height: `font: inherit` would otherwise pull
      // it from an ancestor, and the Tooltip trigger wrapper sets
      // `line-height: 0`, which would collapse the label (overflow: hidden) to
      // zero height.
      lineHeight:
        "[round(var(--form-line-height) * var(--leading-factor, 1), 2px)]",
      // The hover-fill pill is the element's own padded box (the padding is
      // cancelled in layout by equal negative margins), so popovers anchored
      // to the crumb align with the pill automatically.
      paddingBlock: "var(--breadcrumbs-pill-inset)",
      marginBlock: "[calc(-1 * var(--breadcrumbs-pill-inset))]",
      boxSizing: "border-box",
      borderRadius: "md",
      transition: "colors",
      "&:is(a, button):not([aria-disabled=true])": {
        cursor: "pointer",
      },
      "&:is(a, button):not([aria-disabled=true]):hover": {
        color: "neutral.s110",
        background: "neutral.a30",
      },
      // A menu crumb stays highlighted while its dropdown is open.
      "&[aria-expanded=true]": {
        color: "neutral.s110",
        background: "neutral.a30",
      },
      "&:focus-visible": {
        outlineWidth: "2px",
        outlineStyle: "solid",
        outlineColor: "black.a60",
        outlineOffset: "[-2px]",
      },
    },
    label: {
      minWidth: "0",
      overflow: "hidden",
      textOverflow: "ellipsis",
      whiteSpace: "nowrap",
    },
    custom: {
      display: "inline-flex",
      alignItems: "center",
      minWidth: "0",
    },
    icon: {
      color: "neutral.s85",
    },
    // The chevron-down marking a crumb that opens a dropdown menu.
    dropdownIcon: {
      color: "neutral.s85",
    },
    separator: {
      boxSizing: "content-box",
      flexShrink: "0",
      color: "neutral.s85",
      userSelect: "none",
    },
    ellipsisTrigger: {
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      flexShrink: "0",
      color: "neutral.s100",
      cursor: "pointer",
      background: "[none]",
      border: "0",
      // The icon-sized trigger is far below the 24px minimum target size
      // (WCAG 2.5.8); the padding extends the hit area to a square as tall as
      // the item pills, forms the button-shaped hover fill / focus-ring shape,
      // and anchors the ellipsis menu. Equal negative margins cancel it in
      // layout, so the trail (and the width measurement) stays icon-sized —
      // `measure()` compensates where it measures this box directly.
      "--breadcrumbs-ellipsis-inset":
        "calc((var(--breadcrumbs-pill-height) - var(--breadcrumbs-ellipsis-size)) / 2)",
      padding: "var(--breadcrumbs-ellipsis-inset)",
      margin: "[calc(-1 * var(--breadcrumbs-ellipsis-inset))]",
      "& svg": { "--icon-size": "var(--breadcrumbs-ellipsis-size)" },
      boxSizing: "border-box",
      borderRadius: "md",
      transition: "colors",
      "&:hover": {
        color: "neutral.s110",
        background: "neutral.a30",
      },
      "&[aria-expanded=true]": {
        color: "neutral.s110",
        background: "neutral.a30",
      },
      "&:focus-visible": {
        outlineWidth: "2px",
        outlineStyle: "solid",
        outlineColor: "black.a60",
        outlineOffset: "[-2px]",
      },
    },
    // The Tooltip trigger span around a crumb. As a flex item it would default
    // to `min-width: auto`, which blocks the crumb inside from shrinking and
    // so from truncating — pin it shrinkable.
    tooltipWrapper: {
      display: "inline-flex",
      minWidth: "0",
      maxWidth: "full",
    },
    // The hidden layer that renders every item at natural width so the
    // component can measure how much room the full trail needs.
    // `max-content` opts out of absolute-position shrink-to-fit, which would
    // otherwise clamp the row to the nav and shrink the cells being measured.
    measure: {
      display: "flex",
      alignItems: "center",
      position: "absolute",
      top: "0",
      left: "0",
      width: "[max-content]",
      visibility: "hidden",
      pointerEvents: "none",
      whiteSpace: "nowrap",
    },
  },
  variants: {
    // Each size carries the form size of the same name, so a crumb's text and
    // its pill match a button or input beside it. The pill's side padding is
    // narrower than a button's, because the pill reaches into the separator's
    // padding: it stops 1.5px short of the separator at every size.
    size: {
      xxs: {
        root: { ...formSizes.variants.sizes.xxs },
        link: {
          gap: "[3px]",
          paddingInline: "[4.5px]",
          marginInline: "[-4.5px]",
        },
        icon: { "&&": { "--icon-size": "9px" } },
        dropdownIcon: {
          marginInlineStart: "[1px]",
          "&&": { "--icon-size": "9px" },
        },
        separator: { paddingInline: "[6px]", "&&": { "--icon-size": "9px" } },
        ellipsisTrigger: { "--breadcrumbs-ellipsis-size": "12px" },
      },
      xs: {
        root: { ...formSizes.variants.sizes.xs },
        link: {
          gap: "[4px]",
          paddingInline: "[6px]",
          marginInline: "[-6px]",
        },
        icon: { "&&": { "--icon-size": "9px" } },
        dropdownIcon: {
          marginInlineStart: "[1px]",
          "&&": { "--icon-size": "9px" },
        },
        separator: { paddingInline: "[7.5px]", "&&": { "--icon-size": "9px" } },
        ellipsisTrigger: { "--breadcrumbs-ellipsis-size": "12px" },
      },
      sm: {
        root: { ...formSizes.variants.sizes.sm },
        link: {
          gap: "[4px]",
          paddingInline: "[6.5px]",
          marginInline: "[-6.5px]",
        },
        icon: { "&&": { "--icon-size": "12px" } },
        dropdownIcon: {
          marginInlineStart: "[2px]",
          "&&": { "--icon-size": "11px" },
        },
        separator: { paddingInline: "2", "&&": { "--icon-size": "12px" } },
        ellipsisTrigger: { "--breadcrumbs-ellipsis-size": "14px" },
      },
      md: {
        root: { ...formSizes.variants.sizes.md },
        link: {
          gap: "[5px]",
          paddingInline: "[7.5px]",
          marginInline: "[-7.5px]",
        },
        icon: { "&&": { "--icon-size": "14px" } },
        dropdownIcon: {
          marginInlineStart: "[2px]",
          "&&": { "--icon-size": "12px" },
        },
        separator: { paddingInline: "[9px]", "&&": { "--icon-size": "14px" } },
        ellipsisTrigger: { "--breadcrumbs-ellipsis-size": "16px" },
      },
      lg: {
        root: { ...formSizes.variants.sizes.lg },
        link: {
          gap: "[6px]",
          paddingInline: "[8.5px]",
          marginInline: "[-8.5px]",
        },
        icon: { "&&": { "--icon-size": "16px" } },
        dropdownIcon: { "&&": { "--icon-size": "17px" } },
        separator: { paddingInline: "[10px]", "&&": { "--icon-size": "20px" } },
        ellipsisTrigger: { "--breadcrumbs-ellipsis-size": "20px" },
      },
    },
  },
  defaultVariants: {
    size: "md",
  },
});
