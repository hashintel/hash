import { sva } from "@hashintel/ds-helpers/css";

import { formColors } from "../../util/form-color.recipe";
import { formInlineElements, formSizes } from "../../util/form-size.recipe";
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

const collapsedStepper = {
  "&[type=number]:not(:focus)::-webkit-outer-spin-button, &[type=number]:not(:focus)::-webkit-inner-spin-button":
    { marginLeft: "[-11px]" },
  "&[type=number]:not(:focus)::-webkit-textfield-decoration-container, &[type=number]:not(:focus)::-webkit-input-placeholder":
    { left: "0" },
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
      ...formColors.base,
      display: "inline-flex",
      position: "relative",
      "--clear-size": "round(0.625em, 2px)",
    },
    root: {
      display: "inline-flex",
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
      "--clear-offset": "[var(--clear-gap, var(--form-inline-edge))]",
      "&:not(.layer-style_disabled):hover [data-part='clear']": {
        opacity: "1",
        visibility: "visible",
      },
      "&:focus-within [data-part='clear']": {
        opacity: "1",
        visibility: "visible",
        flexShrink: "0",
      },
      "&:focus-within:has([data-part='clear']) input": {
        maxWidth: "[calc(100% - var(--form-inline-size))]",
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
        color: "var(--form-icon-color-hover)",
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
      _placeholder: { color: "var(--form-placeholder-color)" },
      _disabled: { cursor: "auto" },

      // Hide the number step controls in safari + chrome when not focused.
      // Opacity (not appearance) keeps them in the layout, so the input is
      // as wide hidden as shown; collapsedStepper decides who gets their room.
      "&[type=number]:not(:focus)::-webkit-outer-spin-button, &[type=number]:not(:focus)::-webkit-inner-spin-button":
        {
          opacity: 0,
          pointerEvents: "none",
        },
      // The stepper's native width varies by platform; a fixed basis makes its space known
      "&[type=number]::-webkit-outer-spin-button, &[type=number]::-webkit-inner-spin-button":
        {
          marginLeft: "1.5",
          flexBasis: "[11px]",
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
      borderRightWidth: "var(--form-border-width)",
      borderRightStyle: "solid",
      borderRightColor: "[transparent]",
    },
    suffix: {
      borderRightRadius: "var(--base-input-border-radius)",
      borderLeftWidth: "var(--form-border-width)",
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
        background: "[var(--form-affix-subtle-bg)]",
        borderRightColor: "[transparent]",
        borderLeftColor: "[transparent]",
      },
    },
    adornmentButton: {
      color: "var(--form-affix-button-color)",
      cursor: "pointer",
      padding: "0",
      transition:
        "[background var(--form-transition), border var(--form-transition), color var(--form-transition)]",
      "&:not([disabled]):hover": {
        background: "[var(--form-affix-bg-hover)]",
        color: "var(--form-affix-button-color-hover)",
      },
      "&:not([disabled]):hover + [data-part='connector']": {
        fill: "[var(--form-affix-bg-hover)]",
      },
      "&:not([disabled]):active": {
        background: "[var(--form-affix-bg-active)]",
        color: "var(--form-affix-button-color-active)",
      },
      "&:not([disabled]):active + [data-part='connector']": {
        fill: "[var(--form-affix-bg-active)]",
      },
      "&:focus:not(:focus-visible)": { outline: "none" },
      _focusVisible: {
        outline:
          "[var(--form-focus-ring-width) solid var(--form-affix-focus-ring-color)]",
        outlineOffset: "0",
        background: "[var(--form-affix-bg-focus)]",
      },
      "&:focus-visible + [data-part='connector']": {
        fill: "[var(--form-affix-bg-focus)]",
      },
    },
    disabledButton: {
      cursor: "auto",
      "&[disabled]": {
        color: "var(--form-affix-color)",
      },
      "&[disabled][data-variant='subtle']": {
        color: "var(--form-affix-subtle-color)",
      },
    },
    adornmentText: {
      color: "var(--form-affix-color)",
      "&[data-variant='subtle']": {
        color: "var(--form-affix-subtle-color)",
      },
    },
    loading: {
      alignSelf: "center",
      paddingRight: "var(--form-inline-edge)",
      position: "relative",
      right: "[var(--loading-shift, auto)]",
      "& > svg": { "--loading-spinner-size": "var(--form-inline-size)" },
    },
    editIcon: {
      position: "absolute",
      zIndex: "[1]",
      "--clear-inset": "var(--clear-offset)",
      right: "var(--clear-inset)",
      width: "var(--form-inline-size)",
      height: "var(--form-inline-size)",
      flex: "none",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      color: "var(--form-icon-color)",
      cursor: "pointer",
      "& > svg": { "--icon-size": "var(--form-inline-size)" },
      _before: {
        content: "'\\200B'",
        position: "absolute",
        paddingY: "[var(--form-padding-y)]",
        left: "[calc(-1 * var(--form-inline-gap))]",
        right: "[min(0px, -1 * var(--clear-offset))]",
        background: "[var(--form-bg)]",
        zIndex: "[-2]",
        borderRightRadius: "var(--base-input-border-radius)",
      },
    },
    clear: {
      position: "absolute",
      zIndex: "[1]",
      "--clear-inset": "var(--clear-offset)",
      right: "var(--clear-inset)",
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
        right: "[min(0px, -1 * var(--clear-offset))]",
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
      width: "[calc(var(--base-input-connector-width) + 4px)]",
      height: "[100%]",
      color: "var(--form-border-color)",
      strokeWidth: "var(--form-border-width)",
      fill: "[var(--form-bg)]",
      transition: "[fill var(--form-transition), color var(--form-transition)]",
      // Fixes subpixel rounding error in safari
      transform: "scaleX(100.01%)",
    },
    connectRight: {
      left: "[calc(100% - 2px)]",
    },
    connectLeft: {
      right: "[calc(100% - 2px)]",
      maskImage: "[linear-gradient(to right, transparent, black)]",
    },
    connectAdornment: {
      fill: "[var(--form-affix-bg)]",
    },
  },
  variants: {
    variant: {
      default: {
        root: {
          borderColor: "var(--form-border-color)",
          color: "var(--form-color)",
          "--input-pad-start": "var(--base-input-padding-x)",
          "--input-pad-end": "var(--base-input-padding-right)",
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
        adornment: {
          background: "[var(--form-affix-bg)]",
          "&:not([data-variant='subtle']):not([data-icon])": {
            paddingX: "var(--base-input-adornment-padding-x)",
          },
          "&:not([data-variant='subtle'])[data-icon]": {
            paddingX: "var(--base-input-adornment-icon-padding-x)",
          },
        },
        prefix: {
          borderRightColor: "var(--form-divider-color)",
          "&[data-variant='subtle']": {
            paddingLeft: "var(--base-input-adornment-padding-x)",
            paddingRight: "0.5",
            marginRight: "-0.5",
          },
          "&[data-variant='subtle'][data-icon]": {
            paddingLeft: "var(--base-input-adornment-icon-padding-x)",
          },
        },
        suffix: {
          borderLeftColor: "var(--form-divider-color)",
          "&[data-variant='subtle']": {
            paddingLeft: "0.5",
            paddingRight: "var(--base-input-adornment-padding-x)",
            marginLeft: "-0.5",
          },
          "&[data-variant='subtle'][data-icon]": {
            paddingRight: "var(--base-input-adornment-icon-padding-x)",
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
      },
      subtle: {
        wrapper: { ...formColors.variants.states.subtle },
        root: {
          "--adornment-frame-inset": "calc(var(--base-input-padding-x) * 0.2)",
          "--form-inline-edge": "var(--base-input-padding-x)",
          "--clear-offset":
            "[calc(var(--base-input-padding-x) * -1 + var(--form-border-width) + var(--clear-gap, var(--form-inline-edge)))]",
          "--inline-mask-span":
            "calc(var(--clear-offset) + var(--form-inline-size) + var(--form-inline-gap))",
          "&:hover:not(:focus-within):has([data-part='clear']:not([data-hidden])) :is(input, [data-part='styled-value'])":
            {
              maskImage:
                "[linear-gradient(to right, black, black calc(100% - var(--inline-mask-span) - 12px), transparent calc(100% - var(--inline-mask-span)))]",
            },
          "&:not(.layer-style_disabled):not(:hover):not(:focus-within):has([data-part='edit']) :is(input, [data-part='styled-value'])":
            {
              maskImage:
                "[linear-gradient(to right, black, black calc(100% - var(--inline-mask-span) - 12px), transparent calc(100% - var(--inline-mask-span)))]",
            },
          _before: {
            content: '""',
            position: "absolute",
            insetY: "[calc(-1 * var(--form-border-width))]",
            insetX: "[calc(-1 * var(--base-input-padding-x))]",
            borderRadius: "var(--base-input-border-radius)",
            border: "var(--form-border-width) solid var(--form-border-color)",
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
          "&:not(.layer-style_disabled):hover [data-part='edit']": {
            visibility: "hidden",
          },
        },
        prefix: {
          paddingLeft:
            "[calc(var(--spacing-1) + var(--adornment-frame-inset, 0px))]",
          paddingRight: "0.5",
          marginRight:
            "[calc(var(--spacing-0\\.5) * -1 - var(--adornment-frame-inset, 0px))]",
          left: "[calc(var(--base-input-padding-x) * -1 + var(--form-border-width))]",
        },
        suffix: {
          paddingLeft: "0.5",
          paddingRight:
            "[calc(var(--spacing-1) + var(--adornment-frame-inset, 0px))]",
          marginLeft:
            "[calc(var(--spacing-0\\.5) * -1 - var(--adornment-frame-inset, 0px))]",
          right:
            "[calc(var(--base-input-padding-x) * -1 + var(--form-border-width))]",
        },
        loading: {
          "--loading-shift":
            "calc(var(--base-input-padding-x) * -1 + var(--form-border-width))",
        },
        adornment: {
          position: "relative",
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
        adornment: {
          gap: "1",
          _before: { marginRight: "-1" },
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
        adornment: {
          gap: "1",
          _before: { marginRight: "-1" },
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
        adornment: {
          gap: "1",
          _before: { marginRight: "-1" },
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
        adornment: {
          gap: "1",
          _before: { marginRight: "-1" },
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
        adornment: {
          gap: "2",
          _before: { marginRight: "-2" },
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
        input: collapsedStepper,
      },
      sm: {
        wrapper: { ...presetWidthWrapper, ...formWidths.variants.widths.sm },
        root: presetWidthRoot,
        input: collapsedStepper,
      },
      md: {
        wrapper: { ...presetWidthWrapper, ...formWidths.variants.widths.md },
        root: presetWidthRoot,
        input: collapsedStepper,
      },
      lg: {
        wrapper: { ...presetWidthWrapper, ...formWidths.variants.widths.lg },
        root: presetWidthRoot,
        input: collapsedStepper,
      },
      fullWidth: {
        wrapper: {
          ...formWidths.variants.widths.fullWidth,
          width: "[100%]",
        },
        root: {
          width: "[100%]",
        },
        input: collapsedStepper,
      },
      fitContent: {
        wrapper: { ...formWidths.variants.widths.fitContent },
        root: {
          width: "[fit-content]",
          minWidth: "[unset]",
          "&:focus-within:has([data-part='clear']) input": {
            maxWidth: "[none !important]",
          },
        },
        readonly: { width: "[fit-content]" },
        inputWrapper: {
          display: "inline-grid",
          minWidth: "[unset]",
        },
        input: {
          gridArea: "[1 / 1]",
          fieldSizing: "content",
          maskImage: "[none !important]",
          "&[type=number]::-webkit-input-placeholder": {
            paddingRight: "[calc(var(--spacing-1\\.5) + 11px)]",
          },
        },
        styledValueOverlay: {
          maskImage: "[none !important]",
        },
        clear: {
          position: "relative",
          "--clear-inset": "0px",
          gridArea: "[1 / 2]",
          marginLeft:
            "[calc(var(--form-inline-gap) - var(--input-pad-end, 0px))]",
          marginRight: "var(--clear-offset)",
        },
        editIcon: {
          position: "relative",
          "--clear-inset": "0px",
          gridArea: "[1 / 2]",
          marginLeft:
            "[calc(var(--form-inline-gap) - var(--input-pad-end, 0px))]",
          marginRight: "var(--clear-offset)",
        },
      },
    },
    align: {
      left: {
        input: { textAlign: "start" },
        root: {
          "&:focus-within:has([data-part='clear']) input": {
            maxWidth:
              "[calc(100% - var(--form-inline-size) - max(var(--clear-offset), 0px) - var(--form-inline-gap) + var(--input-pad-end, 0px))]",
          },
        },
      },
      center: {
        input: { textAlign: "center" },
        readonly: { textAlign: "center" },
        root: {
          "&:focus-within:has([data-part='clear']) input": {
            "--center-clear-room":
              "calc(var(--form-inline-size) + max(var(--clear-offset), 0px) + var(--form-inline-gap) - var(--input-pad-end, 0px))",
            maxWidth:
              "[calc(100% - 2 * var(--center-clear-room) - var(--center-stepper-room, 0px))]",
          },
        },
      },
      right: {
        input: {
          textAlign: "end",
          "&[type=number]::-webkit-textfield-decoration-container, &[type=number]::-webkit-input-placeholder":
            {
              position: "relative",
              left: "[calc(11px + var(--spacing-1\\.5))]",
            },
          "&[type=number]::-webkit-outer-spin-button, &[type=number]::-webkit-inner-spin-button":
            {
              position: "relative",
              left: "[calc(-100% - var(--spacing-1\\.5))]",
            },
        },
        readonly: { textAlign: "end" },
        root: {
          "&:focus-within:has([data-part='clear']) input": {
            maxWidth:
              "[calc(100% - var(--form-inline-size) - max(var(--clear-offset), 0px) - var(--form-inline-gap) + var(--input-pad-start, 0px))]",
          },
        },
        inputWrapper: { flexDirection: "row-reverse" },
        loading: {
          paddingRight: "0",
          paddingLeft: "var(--form-inline-edge)",
          right: "[auto]",
          left: "[var(--loading-shift, auto)]",
        },
        editIcon: {
          right: "[auto]",
          left: "var(--clear-inset)",
          _before: {
            left: "[min(0px, -1 * var(--clear-offset))]",
            right: "[calc(-1 * var(--form-inline-gap))]",
            borderRightRadius: "[0px]",
            borderLeftRadius: "var(--base-input-border-radius)",
          },
        },
        clear: {
          right: "[auto]",
          left: "var(--clear-inset)",
          _before: {
            left: "[min(0px, -1 * var(--clear-offset))]",
            right: "[calc(-1 * var(--form-inline-gap))]",
            borderRightRadius: "[0px]",
            borderLeftRadius: "var(--base-input-border-radius)",
          },
        },
      },
    },
    loading: {
      true: {
        root: {
          "--clear-gap": "var(--form-inline-gap)",
        },
      },
    },
    willClear: { true: {} },
    editAndClear: {
      true: {
        root: {
          // The clear button takes the pencil's place on hover
          "&:hover:has([data-part='clear']:not([data-hidden])) [data-part='edit']":
            {
              visibility: "hidden",
            },
        },
      },
    },
    hasBrowserControls: { true: {} },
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
        root: {
          "--input-pad-start": "calc(var(--base-input-padding-x) / 2)",
        },
        input: {
          paddingLeft: "[calc(var(--base-input-padding-x) / 2)]",
        },
        styledValueOverlay: {
          paddingLeft: "[calc(var(--base-input-padding-x) / 2)]",
        },
      },
    },
    {
      variant: "default",
      disabled: true,
      css: {
        wrapper: { ...formColors.variants.states.defaultDisabled },
        root: {
          "&:after": {
            content: "''",
            position: "absolute",
            inset: "[calc(-1 * var(--form-border-width))]",
            borderRadius: "var(--base-input-border-radius)",
            pointerEvents: "none",
            transition: "[border var(--form-transition)]",
          },
          "&:has([data-part='adornment-button']:not([disabled]):hover)::after":
            {
              border:
                "var(--form-border-width) solid var(--form-border-color-hover)",
            },
          "&:has([data-part='adornment-button']:not([disabled]):focus-visible)::after":
            {
              border:
                "var(--form-border-width) solid var(--form-border-color-hover)",
              outline:
                "[var(--form-focus-ring-width) solid var(--form-focus-ring-color)]",
            },
        },
      },
    },
    {
      variant: "subtle",
      disabled: true,
      css: {
        root: {
          color: "var(--form-color)",
          "&:has([data-part='adornment-button']:not([disabled]):hover):not(:has(:focus-visible))":
            {
              "--form-border-color": "var(--form-border-color-hover)",
            },
          "&:has([data-part='adornment-button']:not([disabled]):focus-visible)":
            {
              "--form-border-color": "var(--form-border-color-focus)",
            },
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
      variant: "default",
      loading: true,
      align: ["left", "center"],
      css: {
        root: {
          "--input-pad-end": "var(--form-inline-gap)",
        },
        input: {
          paddingRight: "var(--form-inline-gap)",
        },
        styledValueOverlay: {
          paddingRight: "var(--form-inline-gap)",
        },
      },
    },
    {
      variant: "default",
      loading: true,
      align: "right",
      css: {
        root: {
          "--input-pad-start": "var(--form-inline-gap)",
        },
        input: {
          paddingLeft: "var(--form-inline-gap)",
        },
        styledValueOverlay: {
          paddingLeft: "var(--form-inline-gap)",
        },
      },
    },
    {
      align: "center",
      width: ["xs", "sm", "md", "lg", "fullWidth"],
      css: {
        input: {
          maxWidth: "[calc(100% - var(--center-stepper-room, 0px))]",
          marginLeft: "auto",
          position: "relative",
          right: "[var(--center-clear-room, 0px)]",
          "&[type=number]:focus": {
            "--center-stepper-room": "calc(11px + var(--spacing-1\\.5))",
          },
        },
      },
    },
    {
      width: "fitContent",
      align: "right",
      css: {
        input: { gridArea: "[1 / 2]" },
        clear: {
          gridArea: "[1 / 1]",
          marginLeft: "var(--clear-offset)",
          marginRight:
            "[calc(var(--form-inline-gap) - var(--input-pad-start, 0px))]",
        },
        editIcon: {
          gridArea: "[1 / 1]",
          marginLeft: "var(--clear-offset)",
          marginRight:
            "[calc(var(--form-inline-gap) - var(--input-pad-start, 0px))]",
        },
      },
    },
    {
      variant: "subtle",
      width: "fitContent",
      css: {
        root: {
          "&:hover:not(:focus-within):has([data-part='clear']:not([data-hidden])) [data-part='styled-value']":
            {
              maskImage:
                "[linear-gradient(to right, black calc(100% - var(--inline-mask-span)), transparent 0) !important]",
            },
        },
      },
    },
    {
      variant: "subtle",
      width: "fitContent",
      align: "right",
      css: {
        root: {
          "&:hover:not(:focus-within):has([data-part='clear']:not([data-hidden])) [data-part='styled-value']":
            {
              maskImage:
                "[linear-gradient(to left, black calc(100% - var(--inline-mask-span)), transparent 0) !important]",
            },
        },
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
                "[linear-gradient(to left, black, black calc(100% - var(--inline-mask-span) - 12px), transparent calc(100% - var(--inline-mask-span)))]",
            },
          "&:not(.layer-style_disabled):not(:hover):not(:focus-within):has([data-part='edit']) :is(input, [data-part='styled-value'])":
            {
              maskImage:
                "[linear-gradient(to left, black, black calc(100% - var(--inline-mask-span) - 12px), transparent calc(100% - var(--inline-mask-span)))]",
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
