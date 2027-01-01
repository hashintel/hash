/** Whether `value` is well-formed UTF-16 text with no NUL code unit. */
export const isWellFormedText = (value: string): boolean =>
  value.isWellFormed() && !value.includes("\u0000");
