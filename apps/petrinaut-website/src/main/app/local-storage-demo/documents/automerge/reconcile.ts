const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const definedKeys = (value: Record<string, unknown>): string[] =>
  Object.keys(value).filter((key) => value[key] !== undefined);

/** Whether two JSON values are equal, whatever the order of their keys. */
const isEqual = (left: unknown, right: unknown): boolean => {
  if (left === right) {
    return true;
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    return (
      left.length === right.length &&
      left.every((item, index) => isEqual(item, right[index]))
    );
  }
  if (isObject(left) && isObject(right)) {
    const keys = definedKeys(left);
    return (
      keys.length === definedKeys(right).length &&
      keys.every((key) => isEqual(left[key], right[key]))
    );
  }
  return false;
};

/** A copy that shares nothing with `value` and has no `undefined` in it. */
const plainCopy = (value: unknown): unknown =>
  JSON.parse(JSON.stringify(value));

/** The `id` of every item, when each item has one of its own. */
const idsOf = (list: readonly unknown[]): string[] | null => {
  const ids: string[] = [];
  for (const item of list) {
    if (!isObject(item) || typeof item.id !== "string") {
      return null;
    }
    ids.push(item.id);
  }
  return new Set(ids).size === ids.length ? ids : null;
};

const reconcileValue = (
  child: unknown,
  before: unknown,
  after: unknown,
  write: (value: unknown) => void,
): void => {
  if (before === after) {
    return;
  }
  if (Array.isArray(child) && Array.isArray(before) && Array.isArray(after)) {
    // eslint-disable-next-line no-use-before-define -- a value, a list and an object edit one another
    reconcileList(child, before, after);
  } else if (isObject(child) && isObject(before) && isObject(after)) {
    // eslint-disable-next-line no-use-before-define -- as above
    reconcile(child, before, after);
  } else if (!isEqual(before, after)) {
    write(plainCopy(after));
  }
};

/** Items are matched by `id`: one is removed, inserted or edited at a time. */
const reconcileListById = (
  draft: unknown[],
  before: readonly unknown[],
  beforeIds: readonly string[],
  after: readonly unknown[],
  afterIds: readonly string[],
): void => {
  const kept = new Set(afterIds);
  // What the list in `draft` holds as the edits below are made.
  const items = [...before];
  const ids = [...beforeIds];
  const remove = (index: number) => {
    draft.splice(index, 1);
    items.splice(index, 1);
    ids.splice(index, 1);
  };
  for (let index = ids.length - 1; index >= 0; index--) {
    if (!kept.has(ids[index]!)) {
      remove(index);
    }
  }
  for (const [index, item] of after.entries()) {
    const id = afterIds[index]!;
    if (ids[index] === id) {
      reconcileValue(draft[index], items[index], item, (value) => {
        draft[index] = value;
      });
      continue;
    }
    // An item that moved is removed and inserted again.
    const from = ids.indexOf(id, index + 1);
    if (from !== -1) {
      remove(from);
    }
    draft.splice(index, 0, plainCopy(item));
    items.splice(index, 0, item);
    ids.splice(index, 0, id);
  }
};

const reconcileList = (
  draft: unknown[],
  before: readonly unknown[],
  after: readonly unknown[],
): void => {
  const beforeIds = idsOf(before);
  const afterIds = idsOf(after);
  if (beforeIds !== null && afterIds !== null) {
    reconcileListById(draft, before, beforeIds, after, afterIds);
    return;
  }
  let start = 0;
  while (
    start < before.length &&
    start < after.length &&
    isEqual(before[start], after[start])
  ) {
    start++;
  }
  let beforeEnd = before.length;
  let afterEnd = after.length;
  while (
    beforeEnd > start &&
    afterEnd > start &&
    isEqual(before[beforeEnd - 1], after[afterEnd - 1])
  ) {
    beforeEnd--;
    afterEnd--;
  }
  // A list of lists changes length at its end only, and its rows are edited
  // where they are: an Immer draft reports rows that a removal moved as lists
  // replaced, which a JSON handle refuses.
  const holdsLists = before.some(Array.isArray) || after.some(Array.isArray);
  if (beforeEnd !== afterEnd && !holdsLists) {
    draft.splice(
      start,
      beforeEnd - start,
      ...after.slice(start, afterEnd).map(plainCopy),
    );
    return;
  }
  const shared = Math.min(before.length, after.length);
  for (let index = start; index < shared; index++) {
    reconcileValue(draft[index], before[index], after[index], (value) => {
      draft[index] = value;
    });
  }
  if (before.length > shared) {
    draft.splice(shared);
  } else {
    draft.push(...after.slice(shared).map(plainCopy));
  }
};

/**
 * Makes the edits to `draft` that turn `before` into `after`. `draft` holds
 * what `before` holds and is edited in place: it is an Immer draft, or the
 * document inside an Automerge change.
 *
 * The edits are the smallest this can find, so that two sets of them merge. A
 * field is set or deleted. In a list whose items each have an `id` of their
 * own, one item is removed, inserted or edited at a time. In any other list
 * the items that changed are edited where they are when their number is the
 * same, and replaced together otherwise. No list or object that both sides
 * hold is replaced whole.
 */
export const reconcile = (
  draft: Record<string, unknown>,
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>,
): void => {
  for (const key of definedKeys(before)) {
    if (after[key] === undefined) {
      delete draft[key];
    }
  }
  for (const key of definedKeys(after)) {
    reconcileValue(draft[key], before[key], after[key], (value) => {
      draft[key] = value;
    });
  }
};
