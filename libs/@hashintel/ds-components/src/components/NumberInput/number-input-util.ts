/**
 * Formats a number as plain decimal digits. `String(value)` switches to
 * exponent notation from 1e21 upwards and below 1e-6, and in an editable field
 * `1e+21` followed by one more typed digit reads as a different number.
 */
export const toPlainNumberString = (value: number): string => {
  const text = String(value);
  const match = /^(-?)(\d)(?:\.(\d+))?e([+-]\d+)$/.exec(text);
  if (!match) {
    return text;
  }
  const [, sign = "", leadDigit = "", fraction = "", exponentText = "0"] =
    match;
  const digits = leadDigit + fraction;
  const exponent = Number(exponentText);
  return exponent < 0
    ? `${sign}0.${"0".repeat(-exponent - 1)}${digits}`
    : `${sign}${digits}${"0".repeat(exponent - fraction.length)}`;
};

/**
 * Whether an input event is the user editing the field's text in place. The
 * alternative is the browser writing a whole value in its own formatting, as
 * stepping does: Chromium reports that as a plain `Event`, Firefox as an
 * `InputEvent` of type `insertReplacementText`.
 */
export const isTextEdit = (event: Event): event is InputEvent =>
  event instanceof InputEvent && event.inputType !== "insertReplacementText";

/**
 * Whether an edit to a number input should be undone. That covers an edit
 * which takes the value past `Number.MAX_SAFE_INTEGER` in either direction,
 * and one which only adds digits yet leaves the browser unable to read a
 * number: the digits overflowed the float range.
 *
 * An edit that brings a value already past the limit closer to zero is kept,
 * so such a value can be corrected one keystroke at a time.
 */
export const isRejectedNumberInputEdit = ({
  previousValue,
  nextValue,
  insertedText,
  badInput,
}: {
  previousValue: number | null;
  nextValue: number | null;
  /** The text the edit added, where the browser reports it. */
  insertedText: string | null;
  /** Whether the browser cannot read a number from the edited field. */
  badInput: boolean;
}): boolean => {
  if (nextValue === null) {
    return badInput && insertedText !== null && /^\d+$/.test(insertedText);
  }
  const magnitude = Math.abs(nextValue);
  return (
    magnitude > Number.MAX_SAFE_INTEGER &&
    (previousValue === null || magnitude > Math.abs(previousValue))
  );
};
