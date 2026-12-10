const describeType = (value: unknown) =>
  value === null
    ? "null"
    : Array.isArray(value)
      ? "an array"
      : `a ${typeof value}`;

/**
 * Reads the output a routine names `outputKey` from the result of a complete item.
 *
 * Only an empty result says the routine found nothing. Any other result must hold the output, so that a changed
 * output, or the output of another routine, fails rather than reading as nothing found.
 *
 * @returns `null` if the result is empty, which is how Clay reports finding nothing
 * @throws if the result has no `outputKey` output, or one that is empty or isn't an object
 */
export const readRoutineOutput = (
  result: Record<string, unknown>,
  outputKey: string,
): Record<string, unknown> | null => {
  if (!(outputKey in result)) {
    const otherKeys = Object.keys(result);

    if (otherKeys.length === 0) {
      return null;
    }

    throw new Error(
      `Clay's result has no "${outputKey}" output, only ${otherKeys
        .map((key) => `"${key}"`)
        .join(", ")}.`,
    );
  }

  const output = result[outputKey];

  if (typeof output !== "object" || output === null || Array.isArray(output)) {
    throw new Error(
      `Clay's "${outputKey}" output is ${describeType(output)}, not an object.`,
    );
  }

  if (Object.keys(output).length === 0) {
    throw new Error(
      `Clay's "${outputKey}" output is empty, which doesn't say whether anything was found.`,
    );
  }

  return output as Record<string, unknown>;
};
