import { cva } from "@hashintel/ds-helpers/css";

/** The see-through backing of a control over a picture, light or dark as the picture is. */
export const pictureTone = cva({
  variants: {
    dark: {
      false: {
        backgroundColor: "[rgba(255, 255, 255, 0.6)]",
        color: "neutral.s120",
      },
      true: {
        backgroundColor: "[rgba(51, 60, 72, 0.6)]",
        color: "[#ffffff]",
      },
    },
  },
  defaultVariants: { dark: false },
});
