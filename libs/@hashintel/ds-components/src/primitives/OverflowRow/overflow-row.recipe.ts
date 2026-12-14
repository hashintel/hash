import { sva } from "@hashintel/ds-helpers/css";

export const styles = sva({
  slots: [
    "root",
    "scroller",
    "item",
    "itemPreview",
    "separator",
    "plus",
    "summary",
    "measure",
    "input",
    "inputGhost",
  ],
  base: {
    root: {
      display: "flex",
      alignItems: "center",
      gap: "[var(--overflow-row-gap, var(--spacing-1))]",
      position: "relative",
      minWidth: "0",
      maxWidth: "full",
      // Headroom the scroll clip leaves around the items for their highlight
      // rings — zero unless keyboard control can highlight them (the
      // `ringRoom` variant), so non-interactive rows render untouched.
      "--overflow-row-ring-room": "[0px]",
      "&:has([data-ghost]:focus-visible)": {
        outline:
          "[2px solid color-mix(in srgb, var(--colors-black), transparent 80%)]",
        outlineOffset: "[2px]",
      },
    },
    // `scroll` mode's scroll container, nested inside the root (which turns
    // block-level for it). As a block child its width resolves against the
    // root, so the ring-room padding plus equal negative margins expand the
    // clip box outward while the margin box — and every layout the root
    // takes part in — keeps the content size. On the root itself (a flex
    // item whose maxWidth caps the border box) the same trick would eat the
    // padding out of the content instead.
    scroller: {
      display: "flex",
      alignItems: "center",
      gap: "[var(--overflow-row-gap, var(--spacing-1))]",
      overflowX: "auto",
      overflowY: "hidden",
      scrollbarWidth: "[none]",
      "&::-webkit-scrollbar": { display: "none" },
      padding: "[var(--overflow-row-ring-room)]",
      margin: "[calc(-1 * var(--overflow-row-ring-room))]",
      // Keeps scroll-into-view from parking a ringed item flush against the
      // clipped edge.
      scrollPaddingInline: "[calc(2 * var(--overflow-row-ring-room))]",
      // Clipped edges (flagged by the component from the scroll position)
      // fade out through a mask, letting the backdrop show through. The mask
      // paints over the border box, which overhangs the visible edges by the
      // ring room — the stops shift by it so the fade spans the visible
      // 16 px exactly. When both edges clip, the double-attribute selector
      // wins on specificity.
      "&[data-clip-end]": {
        maskImage:
          "[linear-gradient(to right, #000 calc(100% - 16px - var(--overflow-row-ring-room)), transparent calc(100% - var(--overflow-row-ring-room)))]",
      },
      "&[data-clip-start]": {
        maskImage:
          "[linear-gradient(to right, transparent var(--overflow-row-ring-room), #000 calc(16px + var(--overflow-row-ring-room)))]",
      },
      "&[data-clip-start][data-clip-end]": {
        maskImage:
          "[linear-gradient(to right, transparent var(--overflow-row-ring-room), #000 calc(16px + var(--overflow-row-ring-room)), #000 calc(100% - 16px - var(--overflow-row-ring-room)), transparent calc(100% - var(--overflow-row-ring-room)))]",
      },
    },
    item: {
      display: "inline-flex",
      alignItems: "center",
      flexShrink: "0",
      minWidth: "0",
    },
    itemPreview: {
      display: "inline-flex",
      alignItems: "center",
      minWidth: "0",
    },
    separator: {
      display: "inline-flex",
      alignItems: "center",
      flexShrink: "0",
      // Keep literal spaces in text separators, which flex would collapse.
      whiteSpace: "pre",
    },
    // The "+X" badge counting the items hidden by `truncate`.
    plus: {
      flexShrink: "0",
      whiteSpace: "nowrap",
      marginLeft: "[1px]",
      color: "neutral.s80",
      display: "inline-flex",
    },
    summary: {
      minWidth: "0",
      overflow: "hidden",
      textOverflow: "ellipsis",
      whiteSpace: "nowrap",
    },
    // The hidden layer that renders every item at natural width so the
    // component can measure how much room the full row needs. Its gap must
    // match the root's. `max-content` opts out of absolute-position
    // shrink-to-fit, which would otherwise clamp the layer to the root and
    // shrink the cells being measured.
    measure: {
      display: "flex",
      alignItems: "center",
      gap: "[var(--overflow-row-gap, var(--spacing-1))]",
      position: "absolute",
      top: "0",
      left: "0",
      width: "[max-content]",
      visibility: "hidden",
      pointerEvents: "none",
      whiteSpace: "nowrap",
    },
    // The add-item input: only its min width is reserved while items are
    // fitted; it then flexes into whatever is left.
    input: {
      flexGrow: "1",
      flexShrink: "1",
      flexBasis: "[0%]",
      minWidth: "[calc(64px - var(--overflow-row-input-yield, 0px))]",
      maxWidth:
        "[max(calc(100% - var(--overflow-row-content-width, 0px)), min(80%, 300px))]",
      appearance: "none",
      border: "none",
      background: "[transparent]",
      outline: "none",
      padding: "0",
      font: "[inherit]",
      color: "[inherit]",
      marginLeft: "[3px]",
      "&:first-child": { marginLeft: "0" },
      "[data-part='item']:has([data-highlighted]) ~ &": {
        caretColor: "[transparent]",
      },
      _placeholder: {
        color: "[var(--form-placeholder-color, {colors.neutral.s50})]",
      },
    },
    // The focus anchor keyboard control needs when no visible input was
    // asked for - Pinned to the viewport rather than positioned within the row to avoid browser scrolls
    inputGhost: {
      position: "fixed",
      top: "0",
      left: "0",
      width: "[1px]",
      height: "[1px]",
      padding: "0",
      border: "none",
      outline: "none",
      opacity: "0",
      pointerEvents: "none",
    },
  },
  variants: {
    overflow: {
      summary: {
        root: { width: "full", overflow: "hidden" },
      },
      truncate: {
        root: { width: "full", overflow: "hidden" },
      },
      scroll: {
        // Block, so the nested scroller's width resolves by block rules (see
        // the scroller comment above).
        root: { display: "block" },
        input: {
          fieldSizing: "content",
          flexBasis: "[auto]",
          flexShrink: "0",
        },
      },
    },
    gapless: {
      true: {
        root: { "--overflow-row-gap": "[0px]" },
        input: { marginLeft: "[6px]" },
      },
    },
    // Keyboard control can ring the items — give the scroll clip headroom.
    ringRoom: {
      true: {
        root: { "--overflow-row-ring-room": "[2px]" },
      },
    },
    align: {
      left: {},
      right: {
        root: { justifyContent: "flex-end" },
        input: { flexGrow: "0", minWidth: "[1px]" },
      },
      center: {
        root: { justifyContent: "center" },
        input: { flexGrow: "0", minWidth: "[1px]" },
      },
    },
    focusWithin: {
      true: {},
    },
  },
  compoundVariants: [
    // An input alone in a row that cannot size to its text fills the row
    // instead, so its placeholder shows in full.
    {
      align: "right",
      overflow: ["truncate", "summary"],
      css: {
        input: { "&:first-child": { flexGrow: "1", textAlign: "end" } },
      },
    },
    {
      align: "center",
      overflow: ["truncate", "summary"],
      css: {
        input: { "&:first-child": { flexGrow: "1", textAlign: "center" } },
      },
    },
    // A row that stays collapsed while focused gives its input room to type in.
    {
      align: "right",
      overflow: ["truncate", "summary"],
      focusWithin: true,
      css: {
        input: { minWidth: "[64px]", textAlign: "end" },
      },
    },
    {
      align: "center",
      overflow: ["truncate", "summary"],
      focusWithin: true,
      css: {
        input: { minWidth: "[64px]" },
      },
    },
    {
      align: "right",
      overflow: "scroll",
      css: {
        // justify-end would push overflowing content past the inline-start
        // edge, where it cannot be scrolled to; an auto start margin on the
        // first cell right-aligns underflow yet yields once the row fills.
        scroller: {
          "& > :first-child": { marginLeft: "auto" },
        },
        input: {
          "&:first-child": { marginLeft: "auto" },
        },
      },
    },
    {
      align: "center",
      overflow: "scroll",
      css: {
        scroller: {
          _before: {
            content: '""',
            marginLeft: "auto",
            marginRight:
              "[calc(-1 * var(--overflow-row-gap, var(--spacing-1)))]",
          },
          _after: {
            content: '""',
            marginRight: "auto",
            marginLeft:
              "[calc(-1 * var(--overflow-row-gap, var(--spacing-1)))]",
          },
        },
      },
    },
  ],
});
