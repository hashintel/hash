import { css, cva } from "@hashintel/ds-helpers/css";

export const actionClassName = "filter-group-action";

// 0.75× the Button's per-size horizontal padding. Scoped under the marker
// class so the two-class selector reliably out-specifies the button's own
// paddingX atom (same property and layer, so specificity must decide).
export const clearFiltersButton = cva({
  variants: {
    size: {
      xxs: {
        "&.filter-group-action": {
          paddingX: "1.5",
        },
      },
      xs: {
        "&.filter-group-action": {
          paddingX: "1.5",
        },
      },
      sm: {},
      md: {
        "&.filter-group-action": {
          paddingX: "2",
        },
      },
      lg: {
        "&.filter-group-action": {
          paddingX: "3",
        },
      },
    },
  },
  defaultVariants: {
    size: "sm",
  },
});

export const styles = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: "2",
  "& :is(.filter-group-action, :has(> .filter-group-action)) + :is(.filter-group-action, :has(> .filter-group-action))":
    {
      marginInlineStart: "[-5px]",
    },
});
