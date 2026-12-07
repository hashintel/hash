const isList = (value: unknown): value is unknown[] => Array.isArray(value);

/**
 * Makes `target` hold the items of `next`, keeping `target` itself: an index
 * is written only where its item differs, a list held at an index on both
 * sides is updated the same way, and items are added or removed at the end.
 */
export const assignListInPlace = (
  target: unknown[],
  next: readonly unknown[],
): void => {
  const list = target;
  for (const [index, item] of next.entries()) {
    if (index >= list.length) {
      list.push(item);
      continue;
    }
    const held = list[index];
    if (isList(held) && isList(item)) {
      assignListInPlace(held, item);
    } else if (held !== item) {
      list[index] = item;
    }
  }
  if (list.length > next.length) {
    list.splice(next.length);
  }
};

/**
 * Sets `holder[key]` to `value`, keeping a list `holder` already holds under
 * `key` when `value` is a list too, and writing nothing when the value is
 * the one held.
 */
export const assignPropertyInPlace = (
  holder: Record<string, unknown>,
  key: string,
  value: unknown,
): void => {
  const record = holder;
  const held = record[key];
  if (isList(held) && isList(value)) {
    assignListInPlace(held, value);
  } else if (held !== value) {
    record[key] = value;
  }
};

/**
 * Makes `target` hold the properties of `next`, keeping `target` itself:
 * each property is set with {@link assignPropertyInPlace}, and a property
 * that `next` lacks or holds as `undefined` is deleted.
 */
export const assignRecordInPlace = <Target extends Record<string, unknown>>(
  target: Target,
  next: Partial<Target>,
): void => {
  const record: Record<string, unknown> = target;
  const source: Record<string, unknown> = next;
  for (const key of Object.keys(record)) {
    if (source[key] === undefined) {
      delete record[key];
    }
  }
  for (const [key, value] of Object.entries(source)) {
    if (value !== undefined) {
      assignPropertyInPlace(record, key, value);
    }
  }
};
