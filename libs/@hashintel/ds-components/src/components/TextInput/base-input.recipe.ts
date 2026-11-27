import { sva } from "@hashintel/ds-helpers/css";

import { formSizes } from "../../util/form-size.recipe";
import { formWidths } from "../../util/form-width.recipe";

// Shared by the preset width variants (duplicated in select.recipe.ts —
// Panda can only extract same-file spreads): the wrapper holds the preset
// against flex siblings but yields to containers narrower than it.
const presetWidthWrapper = {
  maxWidth: "[100%]",
  minWidth: "[max(var(--form-min-width), min(var(--form-width), 100%))]",
} as const;
const presetWidthRoot = {
  maxWidth: "[100%]",
  minWidth: "var(--form-min-width)",
} as const;

export const baseInputRecipe = sva({
  slots: [
    "wrapper",
    "root",
    "inputWrapper",
    "input",
    "hiddenInput",
    "prefix",
    "suffix",
    "adornment",
    "adornmentButton",
    "adornmentText",
    "disabledButton",
    "loading",
    "editIcon",
    "clear",
    "clearIcon",
    "hideClear",
    "styledValueOverlay",
    "readonly",
    "connector",
    "connectRight",
    "connectLeft",
    "connectAdornment",
  ],
  base: {
    wrapper: {
      ...formWidths.base,
      display: "inline-flex",
      position: "relative",
      "--clear-size": "round(0.625em, 2px)",
      "--clear-padding": "round(0.3125em, 1px)",
      "--clear-icon-size": "calc(var(--clear-size) + var(--clear-padding) * 2)",
    },
    root: {
      display: "inline-flex",
      width: "[fit-content]",
      minWidth: "var(--form-min-width)",
      position: "relative",
      background: "[var(--base-input-background-color)]",
      borderWidth: "var(--form-border-width)",
      borderStyle: "solid",
      borderColor: "[transparent]",
      borderRadius: "var(--base-input-border-radius)",
      transition: "[background 0.15s ease, border 0.15s ease]",
      "--base-input-background-color": "var(--colors-white)",
      "--base-input-focus-color": "var(--colors-neutral-s40)",
      "--base-input-border-color": "var(--colors-neutral-s40)",
      "--base-input-border-hover-color": "var(--colors-neutral-s80)",
      "--clear-offset": "[var(--clear-gap, var(--base-input-padding-right))]",
      "&:not(.layer-style_disabled):hover [data-part='clear']": {
        opacity: "1",
        visibility: "visible",
      },
      // While focused, the clear button joins the layout so the text cannot
      // slide beneath it.
      "&:focus-within [data-part='clear']": {
        opacity: "1",
        visibility: "visible",
        position: "relative",
        flexShrink: "0",
      },
      "&:focus-within [data-part='edit']": {
        display: "none",
      },
    },
    readonly: {
      display: "inline",
    },
    inputWrapper: {
      position: "relative",
      display: "flex",
      alignItems: "center",
      borderRadius: "var(--base-input-border-radius)",
      minWidth: "var(--form-min-width)",
      flex: "[1 1 auto]",
      width: "var(--form-width)",
      maxWidth: "var(--form-width)",
      "&:hover [data-part='edit']": {
        color: "fg.body",
      },
    },
    input: {
      flex: "1",
      minWidth: "0",
      width: "[100%]",
      paddingY: "var(--form-padding-y)",
      appearance: "none",
      outline: "0",
      border: "none",
      bg: "[inherit]",
      color: "[inherit]",
      borderRadius: "var(--base-input-border-radius)",
      _placeholder: { color: "neutral.s80" },
      _disabled: { cursor: "auto" },

      // Hide the number step controls in safari + chrome when not focused.
      // Use opacity (not appearance) so the controls still reserve layout
      // space — otherwise the input would grow when focus reveals them.
      "&[type=number]:not(:focus)::-webkit-outer-spin-button, &[type=number]:not(:focus)::-webkit-inner-spin-button":
        {
          opacity: 0,
          pointerEvents: "none",
        },
      // The stepper's native width varies by platform; a fixed basis makes its space known
      "&[type=number]::-webkit-outer-spin-button, &[type=number]::-webkit-inner-spin-button":
        {
          marginLeft: "1.5",
          flexBasis: "[8px]",
        },
      // Firefox exposes no public selector for the spin buttons, so we can't
      // reserve their space. Hide them permanently to keep the width stable.
      "&[type=number]": {
        // @ts-expect-error moz-appearance is a valid firefox property
        "-moz-appearance": "textfield",
      },
    },
    hiddenInput: {
      color: "[transparent]",
      caretColor: "[transparent]",
    },
    prefix: {
      borderLeftRadius: "var(--base-input-border-radius)",
      borderRightWidth: "1px",
      borderRightStyle: "solid",
      borderRightColor: "[transparent]",
    },
    suffix: {
      borderRightRadius: "var(--base-input-border-radius)",
      borderLeftWidth: "1px",
      borderLeftStyle: "solid",
      borderLeftColor: "[transparent]",
    },
    adornment: {
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      flexShrink: 0,
      whiteSpace: "nowrap",
      // Zero-width strut: the field's baseline stays on its text, not an icon's bottom edge
      _before: { content: "'\\200B'", width: "0" },
      "&[data-variant='subtle']": {
        background: "[transparent]",
        borderRightColor: "[transparent]",
        borderLeftColor: "[transparent]",
      },
    },
    adornmentButton: {
      color: "fg.body",
      cursor: "pointer",
      padding: "0",
      transition:
        "[background 0.15s ease, border 0.15s ease, color 0.15s ease]",
      "&:not([disabled]):hover": {
        background: "neutral.s30",
        color: "neutral.s120",
      },
      "&:not([disabled]):hover + [data-part='connector']": {
        fill: "[var(--colors-neutral-s30)]",
      },
      "&:not([disabled]):active": {
        background: "neutral.s40",
        color: "neutral.s125",
      },
      "&:not([disabled]):active + [data-part='connector']": {
        fill: "neutral.s40",
      },
      "&:focus:not(:focus-visible)": { outline: "none" },
      _focusVisible: {
        outline: "[1px solid var(--colors-neutral-s80)]",
        outlineOffset: "0",
        background: "neutral.s25",
      },
      "&:focus-visible + [data-part='connector']": {
        fill: "neutral.s25",
      },
    },
    disabledButton: {
      cursor: "auto",
      color: "fg.muted",
    },
    adornmentText: {
      color: "fg.muted",
    },
    loading: {
      alignSelf: "center",
      "--loading-pad": "spacing.2",
      paddingRight: "var(--loading-pad)",
      position: "relative",
      right: "[var(--loading-shift, auto)]",
    },
    editIcon: {
      position: "absolute",
      zIndex: "[1]",
      "--edit-inset": "spacing.2",
      right: "var(--edit-inset)",
      paddingX: "0.5",
      display: "flex",
      alignItems: "center",
      color: "fg.muted",
      cursor: "pointer",
      _before: {
        content: "'\\200B'",
        position: "absolute",
        paddingY: "[var(--form-padding-y)]",
        insetX: "0",
        background: "[var(--base-input-background-color)]",
        zIndex: "[-2]",
        borderRightRadius: "var(--base-input-border-radius)",
      },
    },
    clear: {
      position: "absolute",
      zIndex: "[1]",
      "--clear-inset": "var(--clear-offset, var(--spacing-2))",
      right: "var(--clear-inset)",
      padding: "[var(--clear-padding)]",
      display: "flex",
      alignItems: "center",
      opacity: "0",
      // We set visibility and opacity because visibility prevents the clear button from being the first focus target
      // when focusing backwards but opacity allows us to add a transition animation
      visibility: "hidden",
      transition: "[opacity 0.08s ease]",
      color: "neutral.s110",
      cursor: "pointer",
      _hover: { color: "neutral.s125" },
      _focus: { _after: { background: "neutral.s30" }, outline: "none" },
      _before: {
        content: "'\\200B'",
        position: "absolute",
        paddingY: "[var(--form-padding-y)]",
        insetX: "0",
        background: "[var(--base-input-background-color)]",
        zIndex: "[-2]",
        borderRightRadius: "var(--base-input-border-radius)",
      },
      _after: {
        content: "''",
        position: "absolute",
        borderRadius: "full",
        inset: "0",
        zIndex: "[-1]",
      },
    },
    clearIcon: {
      width: "var(--clear-size)",
      height: "var(--clear-size)",
      overflow: "visible",
      strokeWidth: "1px",
    },
    hideClear: {
      visibility: "hidden !important",
    },
    styledValueOverlay: {
      position: "absolute",
      inset: "0",
      display: "flex",
      alignItems: "center",
      pointerEvents: "none",
      overflow: "hidden",
      paddingY: "var(--form-padding-y)",
    },
    connector: {
      position: "absolute",
      top: "0",
      zIndex: "[1]",
      width: "var(--base-input-connector-width)",
      height: "[100%]",
      color: "var(--base-input-border-color)",
      strokeWidth: "1px",
      fill: "[var(--base-input-background-color)]",
      transition: "[fill 0.15s ease, color 0.15s ease]",
      // Fixes subpixel rounding error in safari
      transform: "scaleX(100.01%)",
    },
    connectRight: {
      left: "[100%]",
    },
    connectLeft: {
      right: "[100%]",
      maskImage: "[linear-gradient(to right, transparent, black)]",
    },
    connectAdornment: {
      fill: "[var(--colors-neutral-s20)]",
    },
  },
  variants: {
    variant: {
      default: {
        root: {
          borderColor: "var(--base-input-border-color)",
          color: "fg.body",
          "&:not(.layer-style_disabled):hover": {
            borderColor: "var(--base-input-border-hover-color)",
            "--base-input-background-color": "var(--colors-neutral-s10)",
            "& [data-part='connector']": {
              color: "var(--base-input-border-hover-color)",
            },
          },
          "&:focus-within:not(.layer-style_disabled)": {
            outline: "[1px solid var(--base-input-focus-color)]",
          },
        },
        adornment: {
          background: "neutral.s20",
          "&:not([data-variant='subtle']):not([data-icon])": {
            paddingX: "var(--base-input-adornment-padding-x)",
          },
          "&:not([data-variant='subtle'])[data-icon]": {
            paddingX: "var(--base-input-adornment-icon-padding-x)",
          },
          "&[data-variant='subtle']": {
            paddingX: "1 !important",
          },
        },
        prefix: {
          borderRightColor: "var(--colors-neutral-s40)",
          "&[data-variant='subtle'][data-part='adornment-text']": {
            position: "relative",
            left: "1",
          },
        },
        suffix: {
          borderLeftColor: "var(--colors-neutral-s40)",
          "&[data-variant='subtle'][data-part='adornment-text']": {
            position: "relative",
            right: "1",
          },
        },
        input: {
          paddingLeft: "var(--base-input-padding-x)",
          paddingRight: "var(--base-input-padding-right)",
        },
        styledValueOverlay: {
          paddingLeft: "var(--base-input-padding-x)",
          paddingRight: "var(--base-input-padding-right)",
        },
        loading: {
          "--loading-pad": "var(--base-input-padding-right)",
        },
        editIcon: {
          "--edit-inset": "var(--base-input-padding-right)",
        },
      },
      subtle: {
        root: {
          "--base-input-border-hover-color": "var(--colors-neutral-a40)",
          "--base-input-background-color": "transparent",
          "--clear-offset":
            "[calc(var(--base-input-padding-x) * -1 + 1px + var(--clear-gap, var(--spacing-2)))]",
          "&:hover:not(:focus-within):has([data-part='clear']:not([data-hidden])) :is(input, [data-part='styled-value'])":
            {
              maskImage:
                "[linear-gradient(to right, black, black calc(100% - var(--clear-offset) - var(--clear-icon-size, 24px) - 12px), transparent calc(100% - var(--clear-offset) - var(--clear-icon-size, 24px)))]",
            },
          _before: {
            content: '""',
            position: "absolute",
            insetY: "[-1px]",
            insetX: "[calc(-1 * var(--base-input-padding-x))]",
            borderRadius: "var(--base-input-border-radius)",
            border: "1px solid transparent",
            pointerEvents: "none",
            background: "[var(--base-input-background-color)]",
            transition: "[background 0.15s ease, border 0.15s ease]",
          },
          "&:not(.layer-style_disabled):hover": {
            _before: {
              borderColor: "var(--base-input-border-hover-color)",
            },
          },
          "&:focus-within:not(.layer-style_disabled)": {
            "--base-input-background-color": "var(--colors-white)",
            _before: {
              borderColor: "var(--base-input-border-color)",
            },
          },
          "&:not(.layer-style_disabled):hover [data-part='edit']": {
            visibility: "hidden",
          },
        },
        prefix: {
          paddingLeft: "1",
          left: "[calc(var(--base-input-padding-x) * -1 + 1px)]",
          "&[data-part='adornment-text']": {
            left: "[calc(var(--base-input-padding-x) * -0.8 + 1px)]",
          },
        },
        suffix: {
          paddingRight: "1",
          right: "[calc(var(--base-input-padding-x) * -1 + 1px)]",
          "&[data-part='adornment-text']": {
            right: "[calc(var(--base-input-padding-x) * -0.8 + 1px)]",
          },
        },
        loading: {
          "--loading-shift": "calc(var(--base-input-padding-x) * -1 + 1px)",
        },
        editIcon: {
          "--edit-inset":
            "calc(var(--base-input-padding-x) * -1 + 1px + var(--spacing-2))",
        },
        adornment: {
          position: "relative",
        },
        adornmentButton: {
          paddingX: "1",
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
        },
        adornment: {
          gap: "1",
          _before: { marginRight: "-1" },
          "--base-input-adornment-padding-x": "spacing.2",
          "--base-input-adornment-icon-padding-x": "spacing.1.5",
        },
        readonly: { textStyle: formSizes.variants.sizes.xxs.textStyle },
      },
      xs: {
        wrapper: {
          ...formSizes.variants.sizes.xs,
          "--base-input-border-radius": "radii.md",
          "--base-input-padding-x": "spacing.2",
          "--base-input-padding-right": "spacing.1.5",
        },
        adornment: {
          gap: "1",
          _before: { marginRight: "-1" },
          "--base-input-adornment-padding-x": "spacing.2",
          "--base-input-adornment-icon-padding-x": "spacing.1.5",
        },
        readonly: { textStyle: formSizes.variants.sizes.xs.textStyle },
      },
      sm: {
        wrapper: {
          ...formSizes.variants.sizes.sm,
          "--base-input-border-radius": "radii.lg",
          "--base-input-padding-x": "spacing.2.5",
          "--base-input-padding-right": "spacing.2",
        },
        adornment: {
          gap: "1",
          _before: { marginRight: "-1" },
          "--base-input-adornment-padding-x": "spacing.2.5",
          "--base-input-adornment-icon-padding-x": "spacing.2",
        },
        readonly: { textStyle: formSizes.variants.sizes.sm.textStyle },
      },
      md: {
        wrapper: {
          ...formSizes.variants.sizes.md,
          "--base-input-border-radius": "radii.lg",
          "--base-input-padding-x": "spacing.3",
          "--base-input-padding-right": "spacing.2",
        },
        adornment: {
          gap: "1",
          _before: { marginRight: "-1" },
          "--base-input-adornment-padding-x": "spacing.3",
          "--base-input-adornment-icon-padding-x": "spacing.2",
        },
        readonly: { textStyle: formSizes.variants.sizes.md.textStyle },
      },
      lg: {
        wrapper: {
          ...formSizes.variants.sizes.lg,
          "--base-input-border-radius": "radii.xl",
          "--base-input-padding-x": "spacing.3.5",
          "--base-input-padding-right": "spacing.2.5",
        },
        adornment: {
          gap: "2",
          _before: { marginRight: "-2" },
          "--base-input-adornment-padding-x": "spacing.3.5",
          "--base-input-adornment-icon-padding-x": "spacing.2.5",
        },
        readonly: { textStyle: formSizes.variants.sizes.lg.textStyle },
      },
    },
    invalid: {
      true: {
        root: {
          "--base-input-focus-color": "var(--colors-red-s60)",
          "--base-input-border-color": "var(--colors-red-s60)",
          "--base-input-border-hover-color": "var(--colors-red-s65)",
        },
      },
    },
    disabled: {
      true: {
        root: {
          ...({ layerStyle: "disabled" } as Record<string, string>),
          cursor: "auto",
        },
        editIcon: {
          visibility: "hidden",
        },
      },
    },
    width: {
      xs: {
        wrapper: { ...presetWidthWrapper, ...formWidths.variants.widths.xs },
        root: presetWidthRoot,
      },
      sm: {
        wrapper: { ...presetWidthWrapper, ...formWidths.variants.widths.sm },
        root: presetWidthRoot,
      },
      md: {
        wrapper: { ...presetWidthWrapper, ...formWidths.variants.widths.md },
        root: presetWidthRoot,
      },
      lg: {
        wrapper: { ...presetWidthWrapper, ...formWidths.variants.widths.lg },
        root: presetWidthRoot,
      },
      fullWidth: {
        wrapper: {
          ...formWidths.variants.widths.fullWidth,
          width: "[100%]",
        },
        root: {
          width: "[100%]",
        },
      },
      fitContent: {
        wrapper: { ...formWidths.variants.widths.fitContent },
        root: {
          width: "[fit-content]",
          minWidth: "[unset]",
          "--clear-offset": "[var(--base-input-padding-right)]",
        },
        readonly: { width: "[fit-content]" },
        inputWrapper: {
          display: "inline-grid",
          minWidth: "[unset]",
        },
        input: {
          gridArea: "[1 / 1]",
          fieldSizing: "content",
          // Empty, the browser sizes to the placeholder alone, so it carries the stepper's space
          "&[type=number]::-webkit-input-placeholder": {
            paddingRight: "[calc(var(--spacing-1\\.5) + 8px)]",
          },
        },
        clear: {
          position: "relative",
          "--clear-inset": "auto",
          gridArea: "[1 / 2]",
        },
        editIcon: {
          position: "relative",
          "--edit-inset": "auto",
          gridArea: "[1 / 2]",
        },
      },
    },
    align: {
      left: {
        input: { textAlign: "start" },
        root: {
          "&:focus-within:has([data-part='clear']) input": {
            paddingRight: "[max(var(--clear-offset), 0px)]",
          },
        },
      },
      center: {
        input: { textAlign: "center" },
        readonly: { textAlign: "center" },
        root: {
          "&:focus-within:has([data-part='clear']) input": {
            paddingRight: "[max(var(--clear-offset), 0px)]",
          },
        },
      },
      right: {
        input: {
          textAlign: "end",
          "&[type=number]::-webkit-textfield-decoration-container, &[type=number]::-webkit-input-placeholder":
            {
              position: "relative",
              left: "[calc(8px + var(--spacing-1\\.5))]",
            },
          "&[type=number]::-webkit-outer-spin-button, &[type=number]::-webkit-inner-spin-button":
            {
              position: "relative",
              left: "[calc(-100% - var(--spacing-1\\.5))]",
            },
        },
        readonly: { textAlign: "end" },
        inputWrapper: { flexDirection: "row-reverse" },
        loading: {
          paddingRight: "0",
          paddingLeft: "var(--loading-pad)",
          right: "[auto]",
          left: "[var(--loading-shift, auto)]",
        },
        editIcon: {
          right: "[auto]",
          left: "var(--edit-inset)",
          _before: {
            borderRightRadius: "[0px]",
            borderLeftRadius: "var(--base-input-border-radius)",
          },
        },
        clear: {
          right: "[auto]",
          left: "var(--clear-inset)",
          _before: {
            borderRightRadius: "[0px]",
            borderLeftRadius: "var(--base-input-border-radius)",
          },
        },
      },
    },
    loading: {
      true: {
        root: {
          "--clear-gap": "spacing.1.5",
        },
        editIcon: {
          "--edit-inset": "spacing.1.5",
        },
      },
    },
    willClear: { true: {} },
    editAndClear: {
      true: {
        editIcon: {
          _before: {
            left: "[calc(var(--spacing-1\\.5) * -1 - 1px)]",
          },
        },
      },
    },
    hasIcons: { true: {} },
    hasBrowserControls: {
      true: {
        root: {
          "--clear-offset": "spacing.1",
        },
        clear: {
          position: "relative",
          "--clear-inset": "spacing.1",
          gridArea: "[1 / 2]",
        },
        editIcon: {
          paddingX: "0.5",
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
    subtlePrefix: { true: {} },
  },
  compoundVariants: [
    {
      variant: "default",
      subtlePrefix: true,
      css: {
        input: {
          paddingLeft: "[calc(var(--base-input-padding-x) / 2)]",
        },
        styledValueOverlay: {
          paddingLeft: "[calc(var(--base-input-padding-x) / 2)]",
        },
      },
    },
    {
      variant: "subtle",
      loading: true,
      css: {
        clear: {
          "--clear-inset":
            "calc(var(--base-input-padding-x) * -1 + 1px + var(--spacing-1\\.5))",
        },
        editIcon: {
          "--edit-inset":
            "calc(var(--base-input-padding-x) * -1 + 1px + var(--spacing-1\\.5))",
        },
      },
    },
    {
      variant: "default",
      disabled: true,
      css: {
        root: {
          "--base-input-border-color": "var(--colors-neutral-s50)",
          "--base-input-background-color": "var(--colors-neutral-s20)",
          color: "neutral.s80",
          "&:after": {
            content: "''",
            position: "absolute",
            inset: "[-1px]",
            borderRadius: "var(--base-input-border-radius)",
            pointerEvents: "none",
            transition: "[border 0.15s ease]",
          },
          "&:has([data-part='adornment-button']:not([disabled]):hover)::after":
            {
              border: "1px solid var(--base-input-border-hover-color)",
            },
          "&:has([data-part='adornment-button']:not([disabled]):focus-visible)::after":
            {
              border: "1px solid var(--base-input-border-hover-color)",
              outline: "[1px solid var(--base-input-focus-color)]",
            },
        },
      },
    },
    {
      variant: "subtle",
      disabled: true,
      css: {
        root: {
          color: "neutral.s80",
          "&:has([data-part='adornment-button']:not([disabled]):hover)::before":
            {
              borderColor: "var(--base-input-border-hover-color)",
            },
          "&:has([data-part='adornment-button']:not([disabled]):focus-visible)::before":
            {
              borderColor: "var(--base-input-border-color)",
            },
        },
      },
    },
    {
      variant: "default",
      invalid: true,
      css: {
        root: {
          "&:not(.layer-style_disabled):hover": {
            "--base-input-background-color": "var(--colors-red-s05)",
          },
        },
      },
    },
    {
      variant: "subtle",
      invalid: true,
      css: {
        root: {
          _before: {
            borderColor: "var(--base-input-border-color)",
          },
        },
      },
    },
    {
      variant: "subtle",
      size: "xxs",
      css: {
        root: {
          "--base-input-padding-x": "spacing.2",
        },
      },
    },
    {
      variant: "subtle",
      size: "xs",
      css: {
        root: {
          "--base-input-padding-x": "spacing.2",
        },
      },
    },
    {
      variant: "subtle",
      size: "sm",
      css: {
        root: {
          "--base-input-padding-x": "spacing.2",
        },
      },
    },
    {
      variant: "subtle",
      size: "md",
      css: {
        root: {
          "--base-input-padding-x": "spacing.2",
        },
      },
    },
    {
      variant: "subtle",
      size: "lg",
      css: {
        root: {
          "--base-input-padding-x": "spacing.2",
        },
      },
    },
    {
      hasBrowserControls: true,
      willClear: true,
      css: {
        input: {
          // Hide the number scroll arrows in safari + firefox when not focused
          "&[type=number]::-webkit-outer-spin-button, &[type=number]::-webkit-inner-spin-button":
            {
              WebkitAppearance: "none",
            },
          "&[type=number]": {
            // @ts-expect-error moz-appearance is a valid firefox property
            "-moz-appearance": "textfield",
          },
        },
      },
    },
    {
      hasBrowserControls: true,
      hasIcons: true,
      align: ["left", "center"],
      css: {
        input: {
          paddingRight: "1",
        },
      },
    },
    {
      hasBrowserControls: true,
      editAndClear: true,
      css: {
        editIcon: {
          _before: {
            left: "0",
          },
        },
      },
    },
    {
      hasBrowserControls: true,
      hasIcons: true,
      align: "right",
      variant: "default",
      css: {
        input: {
          paddingLeft:
            "[calc(var(--base-input-padding-x) - var(--base-input-padding-right) + var(--spacing-1))]",
        },
      },
    },
    {
      hasBrowserControls: true,
      hasIcons: true,
      align: "right",
      variant: "subtle",
      css: {
        input: {
          paddingLeft: "1",
        },
      },
    },
    {
      width: "fitContent",
      loading: true,
      css: {
        editIcon: { "--edit-inset": "auto" },
      },
    },
    {
      width: "fitContent",
      align: "right",
      css: {
        input: { gridArea: "[1 / 2]" },
        clear: { gridArea: "[1 / 1]" },
        editIcon: { gridArea: "[1 / 1]" },
      },
    },
    {
      variant: "subtle",
      align: "right",
      css: {
        root: {
          "&:hover:not(:focus-within):has([data-part='clear']:not([data-hidden])) :is(input, [data-part='styled-value'])":
            {
              maskImage:
                "[linear-gradient(to left, black, black calc(100% - var(--clear-offset) - var(--clear-icon-size, 24px) - 12px), transparent calc(100% - var(--clear-offset) - var(--clear-icon-size, 24px)))]",
            },
        },
      },
    },
    {
      editAndClear: true,
      align: "right",
      css: {
        editIcon: {
          _before: {
            left: "0",
            right: "[calc(var(--spacing-1\\.5) * -1 - 1px)]",
          },
        },
      },
    },
    {
      hasBrowserControls: true,
      editAndClear: true,
      align: "right",
      css: {
        editIcon: {
          _before: {
            right: "0",
          },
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
