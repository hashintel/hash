/**
 * The entry a manifest or a plugin declares under this name. A name such as
 * `constructor` is allowed, and every object inherits a value under it.
 */
export const ownEntry = <Value>(
  entries: Readonly<Record<string, Value>> | undefined,
  name: string,
): Value | undefined =>
  entries !== undefined && Object.hasOwn(entries, name)
    ? entries[name]
    : undefined;
