import { sva } from "@hashintel/ds-helpers/css";

import { formColors } from "../../util/form-color.recipe";
import { formInlineElements, formSizes } from "../../util/form-size.recipe";
import { formWidths } from "../../util/form-width.recipe";

// Shared by the preset width variants (duplicated in base-input.recipe.ts —
// Panda can only extract same-file spreads): the wrapper holds the preset
// against flex siblings but yields to containers narrower than it.
const presetWidthWrapper = {
  maxWidth: "[100%]",
  minWidth: "[max(var(--form-min-width), min(var(--form-width), 100%))]",
} as const;
const presetWidthSelect = {
  maxWidth: "[100%]",
  minWidth: "var(--form-min-width)",
} as const;

const clearFade = {
  "&:is(:hover, :focus-within, :has([data-part='trigger'][data-state='open'])):has([data-part='clear']:not([data-hidden])) [data-part='trigger']":
    {
      maskImage:
        "[linear-gradient(var(--select-clear-mask-direction, to right), black, black calc(100% - var(--select-clear-mask-span) - 0.75em), transparent calc(100% - var(--select-clear-mask-span)))]",
    },
} as const;

export const selectRecipe = sva({
  slots: [
    "wrapper",
    "select",
    "trigger",
    "triggerWrapper",
    "prefix",
    "adornment",
    "loading",
    "clear",
    "clearIcon",
    "hideClear",
    "readonly",
    "connector",
    "connectRight",
    "connectLeft",
    "list",
  ],
  base: {
    wrapper: {
      ...formWidths.base,
      ...formColors.base,
      display: "inline-flex",
      position: "relative",
      // The arrow and the clear X share one stroke width. Keep it a whole
      // pixel: browsers round border widths down, but not SVG strokes.
      "--select-stroke-width": "1px",
      // Whole pixels (an even glyph inside even padding) keep the X on the
      // select's middle at every size
      "--select-clear-size": "round(0.625em, 2px)",
      "--select-arrow-size": "round(0.5em, 1px)",
    },
    select: {
      display: "inline-flex",
      cursor: "pointer",
      width: "[fit-content]",
      minWidth: "var(--form-min-width)",
      position: "relative",
      background: "[var(--form-bg)]",
      borderWidth: "var(--form-border-width)",
      borderStyle: "solid",
      borderColor: "[transparent]",
      borderRadius: "var(--base-input-border-radius)",
      transition:
        "[background var(--form-transition), border var(--form-transition)]",
      "--select-arrow-margin-right": "var(--base-input-padding-x)",
      "--select-start-inset": "0px",
      "--select-end-inset": "0px",
      "--select-inline-edge": "var(--form-inline-edge)",
      "--select-clear-inset":
        "calc(var(--form-inline-gap) - var(--base-input-padding-x))",
      "--select-clear-offset": "var(--select-clear-inset)",
      "--select-clear-mask-span":
        "calc(var(--select-clear-offset) + var(--form-inline-size) + var(--form-inline-gap))",
      "--select-arrow-space":
        "calc(var(--select-arrow-shown, 1) * (var(--base-input-padding-x) + var(--select-arrow-size) + var(--select-arrow-margin-right)))",
      "&:has([data-disabled])": { cursor: "auto" },
      "& [data-part='trigger']:focus": { outline: "none" },
      "&:not(.layer-style_disabled):hover [data-part='clear']": {
        opacity: "1",
        visibility: "visible",
      },
      // Visibility and opacity are split across the two focus rules: focus-within
      // drives visibility so the clear stays keyboard-reachable (Chromium's tab
      // navigation honours :focus-within-dependent visibility but skips elements
      // revealed via :has(:focus-visible)), while opacity — the actual visual
      // reveal — only applies for keyboard (:focus-visible) focus.
      "&:focus-within [data-part='clear']": {
        visibility: "visible",
      },
      "&:has(:focus-visible) [data-part='clear']": {
        opacity: "1",
      },
      "&:has([data-part='trigger'][data-state='open']) [data-part='clear']": {
        opacity: "1",
        visibility: "visible",
      },
      "&::after": {
        content: '""',
        display: "block",
        alignSelf: "center",
        marginLeft: "var(--base-input-padding-x)",
        marginRight: "var(--select-arrow-margin-right)",
        width: "var(--select-arrow-size)",
        height: "var(--select-arrow-size)",
        borderRight: "[var(--select-stroke-width) solid currentColor]",
        borderBottom: "[var(--select-stroke-width) solid currentColor]",
        color: "var(--form-icon-color)",
        transform: "[rotate(45deg) translateY(-15%)]",
        flex: "[0 0 auto]",
      },
    },
    readonly: {
      display: "inline",
    },
    triggerWrapper: {
      position: "relative",
      display: "flex",
      alignItems: "center",
      borderRadius: "var(--base-input-border-radius)",
      minWidth: "0",
      flex: "[1 1 auto]",
      width: "[calc(var(--form-width) - var(--select-arrow-space))]",
      maxWidth: "[calc(var(--form-width) - var(--select-arrow-space))]",
    },
    trigger: {
      flex: "1",
      minWidth: "0",
      width: "[100%]",
      paddingY: "var(--form-padding-y)",
      display: "inline",
      alignItems: "center",
      appearance: "none",
      outline: "0",
      border: "none",
      bg: "[inherit]",
      color: "[inherit]",
      borderRadius: "var(--base-input-border-radius)",
      overflow: "hidden",
      textOverflow: "ellipsis",
      whiteSpace: "nowrap",
      "&[data-placeholder-shown]": {
        color: "var(--form-placeholder-color)",
      },
    },
    adornment: {
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      flexShrink: 0,
      whiteSpace: "nowrap",
      color: "var(--form-affix-subtle-color)",
      position: "relative",
      // Zero-width strut: the select's baseline stays on its text, not an icon's bottom edge
      _before: { content: "'\\200B'", width: "0" },
    },
    // Keeps the gap from the arrow, whose own margin is the text padding
    loading: {
      alignSelf: "center",
      position: "relative",
      marginRight:
        "[calc(var(--form-inline-gap) - var(--base-input-padding-x))]",
      "& > svg": { "--loading-spinner-size": "var(--form-inline-size)" },
    },
    clear: {
      position: "absolute",
      zIndex: "[1]",
      right: "var(--select-clear-offset)",
      width: "var(--form-inline-size)",
      height: "var(--form-inline-size)",
      boxSizing: "border-box",
      padding: "0",
      flex: "none",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      opacity: "0",
      // We set visibility and opacity because visibility prevents the clear button from being the first focus target
      // when focusing backwards but opacity allows us to add a transition animation
      visibility: "hidden",
      transition: "[opacity 0.08s ease]",
      color: "var(--form-clear-color)",
      cursor: "pointer",
      _hover: { color: "var(--form-clear-color-hover)" },
      _focus: {
        _after: { background: "[var(--form-clear-bg-focus)]" },
        outline: "none",
      },
      _before: {
        content: "'\\200B'",
        position: "absolute",
        paddingY: "[var(--form-padding-y)]",
        left: "[calc(-1 * var(--form-inline-gap))]",
        right: "[min(0px, -1 * var(--select-clear-offset))]",
        background: "[var(--form-bg)]",
        zIndex: "[-2]",
        borderRightRadius: "var(--base-input-border-radius)",
      },
      _after: {
        content: "''",
        position: "absolute",
        borderRadius: "full",
        inset: "[-2px]",
        zIndex: "[-1]",
      },
    },
    clearIcon: {
      width: "var(--select-clear-size)",
      height: "var(--select-clear-size)",
      overflow: "visible",
      strokeWidth: "var(--select-stroke-width)",
    },
    hideClear: {
      visibility: "hidden !important",
    },
    connector: {
      position: "absolute",
      top: "0",
      zIndex: "[1]",
      width: "[calc(var(--base-input-connector-width) + 4px)]",
      height: "[100%]",
      color: "var(--form-border-color)",
      strokeWidth: "var(--form-border-width)",
      fill: "[var(--form-bg)]",
      transition: "[fill var(--form-transition), color var(--form-transition)]",
      transform: "scaleX(100.01%)",
    },
    connectRight: {
      left: "[calc(100% - 2px)]",
    },
    connectLeft: {
      right: "[calc(100% - 2px)]",
      maskImage: "[linear-gradient(to right, transparent, black)]",
    },
    // At least as wide as the trigger, growing to fit item content up to
    // 18rem. !important beats the SelectableList content min-width (140px).
    list: {
      ...formWidths.base,
      "--select-list-reference-width": "var(--reference-width)",
      width: "[fit-content]",
      minWidth:
        "[max(var(--select-list-reference-width), var(--form-min-width)) !important]",
      "--selectable-list-default-max-width":
        "max(var(--select-list-reference-width), 18rem)",
    },
  },
  variants: {
    variant: {
      default: {
        select: {
          borderColor: "var(--form-border-color)",
          color: "var(--form-color)",
          "--select-start-inset": "var(--base-input-padding-x)",
          "&:not(.layer-style_disabled):hover": {
            "--form-bg": "var(--form-bg-hover)",
            "--form-border-color": "var(--form-border-color-hover)",
          },
          "&:focus-within:not(.layer-style_disabled)": {
            outline:
              "[var(--form-focus-ring-width) solid var(--form-focus-ring-color)]",
          },
          "&:focus-within:not(.layer-style_disabled):not(:hover)": {
            "--form-bg": "var(--form-bg-focus)",
            "--form-border-color": "var(--form-border-color-focus)",
          },
        },
        trigger: {
          paddingLeft: "var(--base-input-padding-x)",
        },
        prefix: {
          paddingLeft: "var(--base-input-adornment-padding-x)",
          paddingRight: "[1px]",
          "&[data-icon]": {
            paddingLeft: "var(--base-input-adornment-icon-padding-x)",
          },
        },
      },
      naked: {
        wrapper: {
          fontSize: "[inherit]",
          lineHeight: "[inherit]",
          fontWeight: "[inherit]",
          letterSpacing: "[inherit]",
        },
        select: {
          ...clearFade,
          borderStyle: "none",
          "--form-bg": "transparent",
          "--base-input-padding-x": "spacing.2",
          "--select-inline-edge": "0px",
          "--select-arrow-margin-right":
            "calc(var(--base-input-padding-x) / 2)",
        },
        trigger: {
          paddingY: "0",
        },
      },
      subtle: {
        wrapper: { ...formColors.variants.states.subtle },
        select: {
          ...clearFade,
          "--form-inline-edge": "var(--base-input-padding-x)",
          "--select-inline-edge":
            "calc(var(--form-inline-edge) - var(--base-input-padding-x) + var(--form-border-width))",
          "--select-arrow-margin-right":
            "calc(var(--base-input-padding-x) / 2)",
          _before: {
            content: '""',
            position: "absolute",
            insetY: "[calc(-1 * var(--form-border-width))]",
            insetX: "[calc(-1 * var(--base-input-padding-x))]",
            borderRadius: "var(--base-input-border-radius)",
            borderWidth: "var(--form-border-width)",
            borderStyle: "solid",
            borderColor: "var(--form-border-color)",
            pointerEvents: "none",
            background: "[var(--form-bg)]",
            transition:
              "[background var(--form-transition), border var(--form-transition)]",
          },
          "&:not(.layer-style_disabled):hover:not(:focus-within)": {
            "--form-bg": "var(--form-bg-hover)",
            "--form-border-color": "var(--form-border-color-hover)",
          },
          "&:focus-within:not(.layer-style_disabled)": {
            "--form-bg": "var(--form-bg-focus)",
            "--form-border-color": "var(--form-border-color-focus)",
          },
        },
        prefix: {
          paddingLeft:
            "[calc(var(--spacing-1) + var(--base-input-padding-x) * 0.2)]",
          paddingRight: "[1px]",
          marginRight: "[calc(var(--base-input-padding-x) * -0.2)]",
          left: "[calc(var(--base-input-padding-x) * -1 + var(--form-border-width))]",
        },
        list: {
          "--select-list-reference-width":
            "calc(var(--reference-width) + var(--base-input-padding-x) * 2)",
          marginLeft: "[calc(-1 * var(--base-input-padding-x))]",
        },
      },
    },
    size: {
      xxs: {
        wrapper: {
          ...formSizes.variants.sizes.xxs,
          "--base-input-border-radius": "radii.md",
          "--base-input-padding-x": "spacing.2",
          "--base-input-padding-right": "spacing.1.5",
          ...formInlineElements.variants.sizes.xxs,
        },
        prefix: {
          "--base-input-adornment-padding-x":
            "calc((var(--spacing-1\\.5) + var(--spacing-2)) / 2)",
          "--base-input-adornment-icon-padding-x":
            "calc((var(--spacing-1) + var(--spacing-1\\.5)) / 2)",
        },
        readonly: { textStyle: formSizes.variants.sizes.xxs.textStyle },
      },
      xs: {
        wrapper: {
          ...formSizes.variants.sizes.xs,
          "--base-input-border-radius": "radii.md",
          "--base-input-padding-x": "spacing.2",
          "--base-input-padding-right": "spacing.1.5",
          ...formInlineElements.variants.sizes.xs,
        },
        prefix: {
          "--base-input-adornment-padding-x": "spacing.2",
          "--base-input-adornment-icon-padding-x": "spacing.1.5",
          "&[data-icon] > svg": { "--icon-size": "14px" },
        },
        readonly: { textStyle: formSizes.variants.sizes.xs.textStyle },
      },
      sm: {
        wrapper: {
          ...formSizes.variants.sizes.sm,
          "--base-input-border-radius": "radii.lg",
          "--base-input-padding-x": "spacing.2.5",
          "--base-input-padding-right": "spacing.2",
          ...formInlineElements.variants.sizes.sm,
        },
        prefix: {
          "--base-input-adornment-padding-x":
            "calc((var(--spacing-2) + var(--spacing-2\\.5)) / 2)",
          "--base-input-adornment-icon-padding-x":
            "calc((var(--spacing-1\\.5) + var(--spacing-2)) / 2)",
        },
        readonly: { textStyle: formSizes.variants.sizes.sm.textStyle },
      },
      md: {
        wrapper: {
          ...formSizes.variants.sizes.md,
          "--base-input-border-radius": "radii.lg",
          "--base-input-padding-x": "spacing.3",
          "--base-input-padding-right": "spacing.2",
          ...formInlineElements.variants.sizes.md,
        },
        prefix: {
          "--base-input-adornment-padding-x": "spacing.2.5",
          "--base-input-adornment-icon-padding-x":
            "calc((var(--spacing-1\\.5) + var(--spacing-2)) / 2)",
          "&[data-icon] > svg": { "--icon-size": "19px" },
        },
        readonly: { textStyle: formSizes.variants.sizes.md.textStyle },
      },
      lg: {
        wrapper: {
          ...formSizes.variants.sizes.lg,
          "--base-input-border-radius": "radii.xl",
          "--base-input-padding-x": "spacing.3.5",
          "--base-input-padding-right": "spacing.2.5",
          ...formInlineElements.variants.sizes.lg,
        },
        prefix: {
          "--base-input-adornment-padding-x":
            "calc((var(--spacing-3) + var(--spacing-3\\.5)) / 2)",
          "--base-input-adornment-icon-padding-x":
            "calc((var(--spacing-2) + var(--spacing-2\\.5)) / 2)",
          "&[data-icon] > svg": { "--icon-size": "21px" },
        },
        readonly: { textStyle: formSizes.variants.sizes.lg.textStyle },
      },
    },
    invalid: {
      true: {
        wrapper: { ...formColors.variants.states.invalid },
      },
    },
    disabled: {
      true: {
        wrapper: { ...formColors.variants.states.disabled },
        select: {
          ...({ layerStyle: "disabled" } as Record<string, string>),
          cursor: "auto",
        },
      },
    },
    width: {
      xs: {
        wrapper: { ...presetWidthWrapper, ...formWidths.variants.widths.xs },
        select: presetWidthSelect,
      },
      sm: {
        wrapper: { ...presetWidthWrapper, ...formWidths.variants.widths.sm },
        select: presetWidthSelect,
      },
      md: {
        wrapper: { ...presetWidthWrapper, ...formWidths.variants.widths.md },
        select: presetWidthSelect,
      },
      lg: {
        wrapper: { ...presetWidthWrapper, ...formWidths.variants.widths.lg },
        select: presetWidthSelect,
      },
      fullWidth: {
        wrapper: { width: "[100%]" },
        select: {
          ...formWidths.variants.widths.fullWidth,
          width: "[100%]",
        },
      },
      fitContent: {
        select: {
          ...formWidths.variants.widths.fitContent,
          width: "[fit-content]",
          minWidth: "[unset]",
        },
        readonly: { width: "[fit-content]" },
        triggerWrapper: {
          display: "inline-grid",
          minWidth: "[unset]",
          width: "[auto]",
          maxWidth: "[none]",
        },
        trigger: {
          gridArea: "[1 / 1]",
          maskImage: "[none !important]",
        },
        clear: {
          position: "relative",
          gridArea: "[1 / 2]",
          marginLeft:
            "[calc(var(--form-inline-gap) - var(--select-end-inset) + var(--select-clear-offset))]",
        },
        list: {
          width: "[auto]",
          "--selectable-list-default-max-width": "100vw",
        },
      },
    },
    align: {
      left: { trigger: { textAlign: "start", justifyContent: "flex-start" } },
      center: {
        trigger: { textAlign: "center", justifyContent: "center" },
        readonly: { textAlign: "center" },
      },
      right: {
        trigger: { textAlign: "end", justifyContent: "flex-end" },
        readonly: { textAlign: "end" },
        loading: {
          marginLeft: "var(--select-inline-edge)",
          marginRight:
            "[calc(var(--form-inline-gap) - var(--select-start-inset))]",
        },
        select: {
          "--select-clear-inset-start": "var(--select-inline-edge)",
          "--select-clear-offset": "var(--select-clear-inset-start)",
          "--select-clear-mask-direction": "to left",
        },
        clear: {
          right: "[auto]",
          left: "var(--select-clear-offset)",
          _before: {
            left: "[min(0px, -1 * var(--select-clear-offset))]",
            right: "[calc(-1 * var(--form-inline-gap))]",
            borderRightRadius: "[0px]",
            borderLeftRadius: "var(--base-input-border-radius)",
          },
        },
      },
    },
    // The spinner sits between the X and the arrow
    loading: {
      true: {
        select: {
          "--select-clear-inset": "var(--form-inline-gap)",
        },
      },
    },
    hideArrow: {
      true: {
        select: {
          "--select-arrow-shown": "0",
          "--select-clear-inset": "var(--select-inline-edge)",
          "&::after": { display: "none" },
        },
        loading: {
          marginRight: "var(--select-inline-edge)",
        },
      },
    },
    willClear: { true: {} },
    hasPrefix: { true: {} },
    overflowRow: {
      true: {
        select: { minWidth: "0" },
      },
    },
    // Multi-select items need the same inter-item gap as Menu lists so that
    // adjacent highlight-style selections read as separate rows
    multiple: {
      true: {
        list: {
          "& [data-part='item'] + [data-part='item']": {
            marginTop: "[1px]",
          },
        },
      },
    },
    connectsRight: {
      true: {
        wrapper: {
          paddingRight: "[calc(var(--base-input-connector-width) / 2 - 1px)]",
        },
      },
    },
    connectsLeft: {
      true: {
        wrapper: {
          paddingLeft: "[calc(var(--base-input-connector-width) / 2 - 1px)]",
        },
      },
    },
    customRender: {
      true: {
        trigger: {
          display: "inline-flex",
        },
      },
    },
    clampTriggerHeight: {
      true: {
        trigger: {
          maxHeight:
            "[calc(round(var(--form-line-height) * var(--leading-factor, 1), 2px) + 2 * var(--form-padding-y))]",
        },
      },
    },
  },
  compoundVariants: [
    {
      variant: "default",
      hasPrefix: true,
      css: {
        select: {
          "--select-start-inset": "calc(var(--base-input-padding-x) / 2)",
        },
        trigger: {
          paddingLeft: "var(--select-start-inset)",
        },
      },
    },
    {
      align: "right",
      loading: true,
      css: {
        select: {
          "--select-clear-inset-start": "var(--select-start-inset)",
        },
      },
    },
    {
      align: "right",
      hideArrow: true,
      css: {
        loading: {
          marginRight:
            "[calc(var(--form-inline-gap) - var(--select-start-inset))]",
        },
      },
    },
    {
      align: "right",
      width: "fitContent",
      css: {
        trigger: { gridArea: "[1 / 2]" },
        clear: {
          gridArea: "[1 / 1]",
          marginLeft: "0",
          marginRight:
            "[calc(var(--form-inline-gap) - var(--select-start-inset) + var(--select-clear-offset))]",
        },
      },
    },
    {
      align: "right",
      customRender: true,
      css: {
        trigger: {
          clipPath: "[inset(0 0 0 var(--select-start-inset))]",
        },
      },
    },
    {
      hideArrow: true,
      loading: true,
      css: {
        select: {
          "--select-clear-inset": "var(--form-inline-gap)",
        },
      },
    },
    {
      variant: "default",
      hideArrow: true,
      css: {
        select: {
          "--select-end-inset": "var(--base-input-padding-right)",
        },
        trigger: {
          paddingRight: "var(--select-end-inset)",
        },
      },
    },
    {
      variant: "default",
      disabled: true,
      css: {
        wrapper: { ...formColors.variants.states.defaultDisabled },
      },
    },
    {
      variant: "subtle",
      disabled: true,
      css: {
        select: {
          color: "var(--form-color)",
        },
      },
    },
    {
      variant: "default",
      invalid: true,
      css: {
        wrapper: { ...formColors.variants.states.defaultInvalid },
      },
    },
    {
      variant: "subtle",
      size: "xxs",
      css: {
        select: {
          "--base-input-padding-x": "spacing.2",
        },
        list: {
          "--base-input-padding-x": "spacing.2",
        },
      },
    },
    {
      variant: "subtle",
      size: "xs",
      css: {
        select: {
          "--base-input-padding-x": "spacing.2",
        },
        list: {
          "--base-input-padding-x": "spacing.2",
        },
      },
    },
    {
      variant: "subtle",
      size: "sm",
      css: {
        select: {
          "--base-input-padding-x": "spacing.2",
        },
        list: {
          "--base-input-padding-x": "spacing.2",
        },
      },
    },
    {
      variant: "subtle",
      size: "md",
      css: {
        select: {
          "--base-input-padding-x": "spacing.2",
        },
        list: {
          "--base-input-padding-x": "spacing.2",
        },
      },
    },
    {
      variant: "subtle",
      size: "lg",
      css: {
        select: {
          "--base-input-padding-x": "spacing.2",
        },
        list: {
          "--base-input-padding-x": "spacing.2",
        },
      },
    },
  ],
  defaultVariants: {
    variant: "default",
    size: "md",
    align: "left",
  },
});
