import { drawerAnatomy } from "@ark-ui/react/anatomy";

import { css, sva } from "@hashintel/ds-helpers/css";

/**
 * The header / body / footer chrome is shared with the Dialog and lives in
 * `../../util/overlay-parts.recipe`; the `--panel-*` custom properties declared
 * on `content` below feed that shared chrome via inheritance.
 *
 * The drawer can be anchored to any viewport edge via the `position` variant,
 * which sets the anchor, the panel's dimensions, the rounded corners (the edge
 * it's flush against stays square), the shadow direction, and the slide
 * animation. `size` feeds `--panel-width` and `--panel-height`; `position`
 * maps the width to `maxWidth` (left/right) or the height to `maxHeight`
 * (top/bottom), since a top/bottom sheet reads best much shorter than a
 * left/right drawer is wide.
 */
export const styles = sva({
  className: "drawer",
  slots: drawerAnatomy.extendWith("stackRoot", "swipeHandle").keys(),
  base: {
    stackRoot: {
      display: "contents",
    },
    /*
     * Swipe-to-close is restricted to a thin strip along the panel's inside
     * edge (the edge facing the viewport centre) rather than the whole panel.
     * The strip runs the full length of that edge, flush against the panel's
     * outer frame; each `position` variant pins it to the relevant edge. Its
     * `zIndex` sits below the close button (which bleeds into the edge gutter on
     * some anchors) so that control stays clickable.
     */
    swipeHandle: {
      position: "absolute",
      zIndex: "[0]",
    },
    positioner: {
      display: "flex",
      position: "fixed",
      inset: "0",
      width: "[100dvw]",
      height: "[100dvh]",
      // `clip`, not `hidden`: a hidden positioner is still programmatically
      // scrollable, so focusing a field while the panel is mid slide-in
      // scrolls the panel's bleed strip into view and strands the drawer
      // offset from the viewport edge.
      overflow: "clip",
      overscrollBehaviorY: "none",
      zIndex: "modal",
    },
    content: {
      "--panel-horizontal-padding": "var(--spacing-5\\.5)",
      "--panel-top-padding": "var(--spacing-4)",
      "--panel-close-button-gap": "var(--spacing-3\\.5)",
      "--panel-card-radius": "radii.2xl",
      "--bleed": "3rem",
      position: "relative",
      display: "flex",
      flexDirection: "column",
      width: "[100%]",
      outline: "none",
      backgroundColor: "neutral.s10",
      padding: "1",
      transition: "[transform 0.2s ease, translate 0.15s ease]",
      /* Bleed effect */
      "&::after": {
        content: "''",
        position: "absolute",
        backgroundColor: "[inherit]",
        pointerEvents: "none",
      },
      _open: {
        animationDuration: "normal",
      },
      _closed: {
        animationDuration: "fast",
      },
      "&[data-swiping]": {
        animationName: "[none !important]",
      },
      "&:not([data-swiping])": {
        userSelect: "[text !important]",
      },
    },
  },
  variants: {
    variant: {
      partitionedFooter: {},
      plain: {
        content: {
          padding: "0",
          backgroundColor: "white",
          border: "[1px solid {colors.neutral.s50}]",
          "--panel-card-radius": "calc({radii.3xl} - 1px)",
        },
      },
    },
    size: {
      sm: {
        content: {
          "--panel-width": "520px",
          "--panel-height": "280px",
          "--panel-horizontal-padding": "var(--spacing-4)",
          "--panel-top-padding": "var(--spacing-3\\.5)",
          "--panel-close-button-gap": "var(--spacing-2\\.5)",
        },
      },
      md: {
        content: { "--panel-width": "640px", "--panel-height": "400px" },
      },
      lg: {
        content: { "--panel-width": "860px", "--panel-height": "560px" },
      },
      xl: {
        content: { "--panel-width": "1060px", "--panel-height": "720px" },
      },
    },
    position: {
      right: {
        positioner: {
          justifyContent: "flex-end",
          alignItems: "stretch",
          paddingLeft: "[10svw]",
        },
        content: {
          height: "[100dvh]",
          maxWidth: "[var(--panel-width)]",
          borderTopLeftRadius: "3xl",
          borderBottomLeftRadius: "3xl",
          borderTopRightRadius: "[0]",
          borderBottomRightRadius: "[0]",
          boxShadow:
            "[-1px 0 0 0 rgba(0, 0, 0, 0.03), -1px 0 2px -1px rgba(0, 0, 0, 0.06), -8px 0 16px -6px rgba(0, 0, 0, 0.09), -18px 0 32px -14px rgba(0, 0, 0, 0.16)]",
          "&::after": {
            insetBlock: "0",
            left: "[100%]",
            width: "var(--bleed)",
          },
          _open: { animationName: "drawerSlideInRight" },
          _closed: { animationName: "drawerSlideOutRight" },
        },
        swipeHandle: {
          insetBlock: "0",
          left: "0",
          width: "[calc(var(--panel-horizontal-padding) - 2px)]",
        },
      },
      left: {
        positioner: {
          justifyContent: "flex-start",
          alignItems: "stretch",
          paddingRight: "[10svw]",
        },
        content: {
          height: "[100dvh]",
          maxWidth: "[var(--panel-width)]",
          borderTopRightRadius: "3xl",
          borderBottomRightRadius: "3xl",
          borderTopLeftRadius: "[0]",
          borderBottomLeftRadius: "[0]",
          boxShadow:
            "[1px 0 0 0 rgba(0, 0, 0, 0.03), 1px 0 2px -1px rgba(0, 0, 0, 0.06), 8px 0 16px -6px rgba(0, 0, 0, 0.09), 18px 0 32px -14px rgba(0, 0, 0, 0.16)]",
          "&::after": {
            insetBlock: "0",
            right: "[100%]",
            width: "var(--bleed)",
          },
          _open: { animationName: "drawerSlideInLeft" },
          _closed: { animationName: "drawerSlideOutLeft" },
        },
        swipeHandle: {
          insetBlock: "0",
          right: "0",
          width: "[calc(var(--panel-horizontal-padding) - 2px)]",
        },
      },
      top: {
        positioner: {
          flexDirection: "column",
          justifyContent: "flex-start",
          alignItems: "stretch",
          paddingBottom: "[20svh]",
        },
        content: {
          height: "[100%]",
          maxHeight: "[var(--panel-height)]",
          borderBottomLeftRadius: "3xl",
          borderBottomRightRadius: "3xl",
          borderTopLeftRadius: "[0]",
          borderTopRightRadius: "[0]",
          boxShadow:
            "[0 1px 0 0 rgba(0, 0, 0, 0.03), 0 1px 2px -1px rgba(0, 0, 0, 0.06), 0 8px 16px -6px rgba(0, 0, 0, 0.09), 0 18px 32px -14px rgba(0, 0, 0, 0.16)]",
          "&::after": {
            insetInline: "0",
            bottom: "[100%]",
            height: "var(--bleed)",
          },
          _open: { animationName: "drawerSlideInTop" },
          _closed: { animationName: "drawerSlideOutTop" },
        },
        swipeHandle: {
          insetInline: "0",
          bottom: "0",
          height: "[calc(var(--panel-top-padding) - 2px)]",
        },
      },
      bottom: {
        positioner: {
          flexDirection: "column",
          justifyContent: "flex-end",
          alignItems: "stretch",
          paddingTop: "[10svh]",
        },
        content: {
          height: "[100%]",
          maxHeight: "[var(--panel-height)]",
          borderTopLeftRadius: "3xl",
          borderTopRightRadius: "3xl",
          borderBottomLeftRadius: "[0]",
          borderBottomRightRadius: "[0]",
          boxShadow:
            "[0 -1px 0 0 rgba(0, 0, 0, 0.03), 0 -1px 2px -1px rgba(0, 0, 0, 0.06), 0 -8px 16px -6px rgba(0, 0, 0, 0.09), 0 -18px 32px -14px rgba(0, 0, 0, 0.16)]",
          "&::after": {
            insetInline: "0",
            top: "[100%]",
            height: "var(--bleed)",
          },
          _open: { animationName: "drawerSlideInBottom" },
          _closed: { animationName: "drawerSlideOutBottom" },
        },
        swipeHandle: {
          insetInline: "0",
          top: "0",
          height: "[calc(var(--panel-top-padding) - 2px)]",
        },
      },
    },
  },
  defaultVariants: {
    size: "md",
    position: "right",
    variant: "partitionedFooter",
  },
});

/**
 * Suppresses the *enter* animation (data-state=open) for a drawer that is taking
 * over from a sibling with the same swap key, so it appears in place instead of
 * sliding in. Applied alongside the `content` and `backdrop` classes.
 */
export const skipEnterAnimationClass = css({
  "&[data-state=open]": {
    animationName: "[none !important]",
  },
});

/**
 * Applied to the drawer panel once its enter animation has finished, to strip
 * `transform`, `will-change`, and `translate` to support monaco's poorly designed
 * fixed position autocomplete suggestions. Can be removed if monaco fixes this issue
 * */
export const settledClass = css({
  "&:not([data-swiping])": {
    transform: "[none !important]",
    willChange: "[auto !important]",
    translate: "[none !important]",
  },
});
