import { validateEntityName } from "@hashintel/petrinaut-core";

/**
 * Why `name` cannot be a scenario's name: it is not written the way a
 * scenario's name is, or another scenario has it (the caller leaves the one
 * being edited out of `existingNames`). `undefined` when it can.
 */
export function validateScenarioName(
  name: string,
  existingNames: ReadonlySet<string>,
): string | undefined {
  const result = validateEntityName("scenario", name);
  if (!result.valid) {
    return result.error;
  }
  if (existingNames.has(result.name)) {
    return `A scenario named "${result.name}" already exists. Choose a unique name.`;
  }
  return undefined;
}
