import { useState } from "react";

import { cx } from "@hashintel/ds-helpers/css";

import {
  flashInvalidInput,
  isRejectedNumberInputKey,
} from "../../util/form-shared";
import { BaseInput, type BaseInputProps } from "../TextInput/base-input";
import {
  isRejectedNumberInputEdit,
  isTextEdit,
  toPlainNumberString,
} from "./number-input-util";
import { numberInputRecipe } from "./number-input.recipe";

import type { FormInputWidth } from "../../util/form-shared";

// Disable scrolling over a number input while it is focused
// this prevents accidental changing of input while scrolling. The listener is
// added on focus and removed on blur, so we need a stable reference here.
const preventWheel = (event: WheelEvent) => {
  event.preventDefault();
};

const getStepPrecision = (step: number): number => {
  const stepStr = toPlainNumberString(step);
  const decimalIdx = stepStr.indexOf(".");
  return decimalIdx >= 0 ? stepStr.length - decimalIdx - 1 : 0;
};

const getMaxNumberCharCount = (max: number, step: number | "any"): number => {
  const integerDigits = Math.max(
    1,
    toPlainNumberString(Math.floor(Math.abs(max))).length,
  );
  if (step === "any" || Number.isInteger(step)) {
    return integerDigits;
  }
  const precision = getStepPrecision(step);
  // +0.5 for the decimal point (narrower than a digit)
  return integerDigits + precision + 0.5;
};

type FieldText = {
  text: string;
  value: number | null;
  /** Whether the browser could not read a number from the field. */
  badInput: boolean;
};

/**
 * Sets the text a number input shows. The instance setter keeps React's record
 * of the value in step. The prototype setter then writes the text itself, past
 * any wrapper on the instance: testing tools such as user-event install one
 * that reformats the text as `String(Number(text))`, exponent notation included.
 */
const writeInputText = (input: HTMLInputElement, text: string) => {
  // eslint-disable-next-line no-param-reassign
  input.value = text;
  Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  )?.set?.call(input, text);
};

export const NumberInput = ({
  value,
  min = 0,
  max = Number.MAX_SAFE_INTEGER,
  step = 1,
  width,
  inputMode,
  onChange,
  onFocus,
  onBlur,
  onKeyDown,
  hideStepper,
  className,
  ...props
}: Omit<
  BaseInputProps,
  | "type"
  | "minLength"
  | "maxLength"
  | "spellcheck"
  | "value"
  | "onChange"
  | "width"
  | "inputElementProps"
  | "style"
> & {
  value: number | null | undefined;
  /** Preset input width. `maxNumber` sizes the input to fit the `max` value when one is set; assumes the stepper is hidden. */
  width?: FormInputWidth | "maxNumber";
  hideStepper?: boolean;
  onChange: (
    value: number | null,
    event: React.ChangeEvent<HTMLInputElement>,
  ) => void;
}) => {
  const isInteger = step !== "any" && Number.isInteger(step);
  if (isInteger ? max > Number.MAX_SAFE_INTEGER : max > Number.MAX_VALUE) {
    // eslint-disable-next-line no-console
    console.error(
      isInteger
        ? "The max number should be a safe js integer value"
        : "The max number should be a safe float value",
    );
  }

  // The field keeps its own text for as long as that text still stands for
  // `value`. Rendering `value` back instead would rewrite the text mid-edit:
  // "1.0" would collapse to "1", and a 22-digit number would become "1e+21".
  // Once `value` moves away the text is dropped, so that it cannot come back
  // when `value` later returns to the same number.
  const [fieldText, setFieldText] = useState<FieldText | null>(null);
  const currentValue = value ?? null;
  const shown = fieldText?.value === currentValue ? fieldText : null;
  if (fieldText !== null && shown === null) {
    setFieldText(null);
  }
  const text =
    shown?.text ??
    (currentValue === null ? "" : toPlainNumberString(currentValue));

  const fitsMaxNumber =
    width === "maxNumber" &&
    !(max === Number.MAX_SAFE_INTEGER && step === "any");

  return (
    <BaseInput
      {...props}
      className={cx(
        numberInputRecipe({
          variant: props.variant,
          hideStepper,
          maxNumber: fitsMaxNumber,
        }),
        className,
      )}
      style={
        fitsMaxNumber
          ? ({
              "--number-input-max-chars": getMaxNumberCharCount(max, step),
            } as React.CSSProperties)
          : undefined
      }
      type="number"
      value={currentValue === null ? null : text}
      min={min}
      max={max}
      step={step}
      width={width === "maxNumber" ? "fullWidth" : width}
      inputMode={inputMode ?? (isInteger ? "numeric" : "decimal")}
      onFocus={(event) => {
        onFocus?.(event);
        event.target.addEventListener("wheel", preventWheel, {
          passive: false,
        });
      }}
      onBlur={(event) => {
        onBlur?.(event);
        event.target.removeEventListener("wheel", preventWheel);
      }}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (
          !event.defaultPrevented &&
          isRejectedNumberInputKey(event, isInteger)
        ) {
          event.preventDefault();
          flashInvalidInput(event.currentTarget);
        }
      }}
      onChange={(newText, event) => {
        const input = event.target;
        const { badInput } = input.validity;
        // Stepping is not a text edit, and reports the browser's own formatting of the number
        const textEdit = isTextEdit(event.nativeEvent)
          ? event.nativeEvent
          : null;
        const typedValue = Number.parseFloat(newText);
        const newValue = Number.isNaN(typedValue)
          ? null
          : isInteger
            ? Math.trunc(typedValue)
            : typedValue;

        // Unreadable text cannot be put back, so an edit made on top of it is never undone
        if (
          !shown?.badInput &&
          isRejectedNumberInputEdit({
            previousValue: currentValue,
            nextValue: newValue,
            insertedText: textEdit?.data ?? null,
            badInput,
          })
        ) {
          writeInputText(input, text);
          flashInvalidInput(input);
          return;
        }

        const newFieldText =
          newValue === null || (textEdit !== null && newValue === typedValue)
            ? newText
            : toPlainNumberString(newValue);
        if (newFieldText !== newText) {
          writeInputText(input, newFieldText);
        }
        setFieldText({ text: newFieldText, value: newValue, badInput });
        onChange(newValue, event);
      }}
    />
  );
};

// Stable name for the docs Stage code serializer under minification
NumberInput.displayName = "NumberInput";
