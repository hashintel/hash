import { cva } from "@hashintel/ds-helpers/css";

/**
 * The colours of the controls over a picture, light or dark as the picture is.
 * They are the canvas's own controls with a see-through backing, which keeps
 * them readable over whatever the picture shows.
 */
export const pictureTone = cva({
  variants: {
    dark: {
      false: {
        "--picture-control-backing": "rgba(255, 255, 255, 0.6)",
        "--picture-control-border": "rgba(0, 0, 0, 0.15)",
        color: "neutral.s120",
      },
      true: {
        "--picture-control-backing": "rgba(51, 60, 72, 0.6)",
        "--picture-control-border": "rgba(255, 255, 255, 0.17)",
        color: "[#ffffff]",
      },
    },
  },
  defaultVariants: { dark: false },
});
