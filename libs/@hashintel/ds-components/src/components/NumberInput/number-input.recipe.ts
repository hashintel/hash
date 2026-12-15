import { cva } from "@hashintel/ds-helpers/css";

export const numberInputRecipe = cva({
  variants: {
    // A number can be far shorter than text: the minimum width fits two digits
    variant: {
      default: {
        "--form-min-width":
          "[calc(2ch + var(--base-input-padding-x) + var(--base-input-padding-right)) !important]",
      },
      subtle: {
        "--form-min-width": "[2ch !important]",
      },
    },
    // The base recipe only fades the spin buttons out while unfocused, keeping their space
    hideStepper: {
      true: {
        "& input[type=number]::-webkit-outer-spin-button": {
          display: "none",
        },
        "& input[type=number]::-webkit-inner-spin-button": {
          display: "none",
        },
        "& input[type=number]::-webkit-input-placeholder": {
          paddingRight: "0",
          left: "0",
        },
        "& input[type=number]::-webkit-textfield-decoration-container": {
          left: "0",
        },
        "& input[type=number]:focus": {
          "--center-stepper-room": "0px",
        },
      },
    },
    maxNumber: { true: {} },
  },
  compoundVariants: [
    {
      variant: "default",
      maxNumber: true,
      css: {
        width:
          "[calc(var(--number-input-max-chars) * (1ch + 1px) + var(--base-input-padding-x) + var(--base-input-padding-right)) !important]",
      },
    },
    {
      variant: "subtle",
      maxNumber: true,
      css: {
        width: "[calc(var(--number-input-max-chars) * (1ch + 1px)) !important]",
      },
    },
  ],
  defaultVariants: {
    variant: "default",
  },
});
