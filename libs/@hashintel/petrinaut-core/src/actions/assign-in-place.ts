/**
 * Makes `target` hold the items of `next`, keeping `target` itself: an index
 * is written only where its item differs, a list held at an index on both
 * sides is updated the same way, and items are added or removed at the end.
 */
export const assignListInPlace = <Item>(
  target: Item[],
  next: readonly Item[],
): void => {
  const list = target;
  for (const [index, item] of next.entries()) {
    if (index >= list.length) {
      list.push(item);
      continue;
    }
    const held = list[index];
    if (Array.isArray(held) && Array.isArray(item)) {
      assignListInPlace(held as unknown[], item as readonly unknown[]);
    } else if (held !== item) {
      list[index] = item;
    }
  }
  if (list.length > next.length) {
    list.splice(next.length);
  }
};

/**
 * Makes `target` hold the properties of `next`, keeping `target` itself: a
 * property is written only where its value differs, a list held under a key
 * on both sides is updated with {@link assignListInPlace}, and a property
 * that `next` lacks or holds as `undefined` is deleted.
 */
export const assignRecordInPlace = <Target extends object>(
  target: Target,
  next: Partial<Target>,
): void => {
  const assigned = target as Record<string, unknown>;
  const source = next as Record<string, unknown>;
  for (const key of Object.keys(assigned)) {
    if (source[key] === undefined) {
      delete assigned[key];
    }
  }
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined) {
      continue;
    }
    const held = assigned[key];
    if (Array.isArray(held) && Array.isArray(value)) {
      assignListInPlace(held as unknown[], value as readonly unknown[]);
    } else if (held !== value) {
      assigned[key] = value;
    }
  }
};
