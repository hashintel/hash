const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const definedKeys = (value: Record<string, unknown>): string[] =>
  Object.keys(value).filter((key) => value[key] !== undefined);

/** Whether two JSON values are equal, whatever the order of their keys. */
export const isEqual = (left: unknown, right: unknown): boolean => {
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

const idOf = (item: unknown): string | null =>
  isObject(item) && typeof item.id === "string" ? item.id : null;

/** The `id` of every item, when each item has one of its own. */
const idsOf = (list: readonly unknown[]): string[] | null => {
  const ids: string[] = [];
  for (const item of list) {
    const id = idOf(item);
    if (id === null) {
      return null;
    }
    ids.push(id);
  }
  return new Set(ids).size === ids.length ? ids : null;
};

const indexOfId = (list: readonly unknown[], id: string): number =>
  list.findIndex((item) => idOf(item) === id);

const applyToValue = (
  child: unknown,
  before: unknown,
  after: unknown,
  write: (value: unknown) => void,
): void => {
  if (before === after) {
    return;
  }
  // A list or an object is edited inside. Where `draft` holds another kind
  // of value in its place, `before` does not describe it, and it stays.
  if (Array.isArray(before) && Array.isArray(after)) {
    if (Array.isArray(child)) {
      // eslint-disable-next-line no-use-before-define -- a value, a list and an object edit one another
      applyToList(child, before, after);
      return;
    }
    if (child !== undefined) {
      return;
    }
  } else if (isObject(before) && isObject(after)) {
    if (isObject(child)) {
      // eslint-disable-next-line no-use-before-define -- as above
      applyEdits(child, before, after);
      return;
    }
    if (child !== undefined) {
      return;
    }
  }
  if (!isEqual(before, after)) {
    write(plainCopy(after));
  }
};

/**
 * The ids both lists hold that keep their order from `before` to `after`: a
 * longest run of them. The others changed place.
 */
const idsInPlace = (
  beforeIds: readonly string[],
  afterIds: readonly string[],
): Set<string> => {
  const positionBefore = new Map(beforeIds.map((id, index) => [id, index]));
  const shared = afterIds.filter((id) => positionBefore.has(id));
  const positions = shared.map((id) => positionBefore.get(id)!);
  /** For each item, the length of the longest rising run that ends on it, and the item before it in that run. */
  const length = positions.map(() => 1);
  const previous = positions.map(() => -1);
  let last = -1;
  for (let index = 0; index < positions.length; index++) {
    for (let earlier = 0; earlier < index; earlier++) {
      if (
        positions[earlier]! < positions[index]! &&
        length[earlier]! + 1 > length[index]!
      ) {
        length[index] = length[earlier]! + 1;
        previous[index] = earlier;
      }
    }
    if (last === -1 || length[index]! > length[last]!) {
      last = index;
    }
  }
  const inPlace = new Set<string>();
  for (let index = last; index !== -1; index = previous[index]!) {
    inPlace.add(shared[index]!);
  }
  return inPlace;
};

/** Items are matched by `id`: one is removed, inserted or edited at a time. */
const applyToListById = (
  draft: unknown[],
  before: readonly unknown[],
  beforeIds: readonly string[],
  after: readonly unknown[],
  afterIds: readonly string[],
): void => {
  if (isEqual(beforeIds, afterIds)) {
    // Only fields changed. An item is looked for where `before` had it
    // first: reading `draft` is the slow part when it is an Automerge
    // document.
    for (const [position, item] of after.entries()) {
      const beforeItem = before[position];
      if (beforeItem === item) {
        continue;
      }
      const id = afterIds[position]!;
      const index =
        idOf(draft[position]) === id ? position : indexOfId(draft, id);
      if (index !== -1) {
        applyToValue(draft[index], beforeItem, item, (value) => {
          draft[index] = value;
        });
      }
    }
    return;
  }
  const kept = new Set(afterIds);
  const had = new Set(beforeIds);
  const inPlace = idsInPlace(beforeIds, afterIds);
  /** The id of each item of `draft`, kept in step with the edits below. */
  const draftIds = draft.map(idOf);
  const remove = (index: number) => {
    draft.splice(index, 1);
    draftIds.splice(index, 1);
  };
  const insert = (index: number, item: unknown, id: string) => {
    draft.splice(index, 0, item);
    draftIds.splice(index, 0, id);
  };
  /** Items that change place, as `draft` held them: put back below, since a list has no move. */
  const taken = new Map<string, unknown>();
  for (const id of beforeIds) {
    const index = draftIds.indexOf(id);
    if (index === -1) {
      continue;
    }
    if (!kept.has(id)) {
      remove(index);
    } else if (!inPlace.has(id)) {
      taken.set(id, plainCopy(draft[index]));
      remove(index);
    }
  }
  /** Where the next item goes: after the last item of `after` found in `draft`. */
  let insertAt = 0;
  for (const [position, item] of after.entries()) {
    const id = afterIds[position]!;
    const beforeItem = had.has(id) ? before[beforeIds.indexOf(id)] : undefined;
    const moved = taken.get(id);
    if (moved !== undefined) {
      if (isObject(moved) && isObject(beforeItem) && isObject(item)) {
        // eslint-disable-next-line no-use-before-define -- as above
        applyEdits(moved, beforeItem, item);
      }
      insert(insertAt, moved, id);
      insertAt += 1;
      continue;
    }
    const index = draftIds.indexOf(id);
    if (index !== -1) {
      // An item `before` did not list keeps what `draft` holds for it.
      if (beforeItem !== undefined && beforeItem !== item) {
        applyToValue(draft[index], beforeItem, item, (value) => {
          draft[index] = value;
        });
      }
      insertAt = index + 1;
      continue;
    }
    if (beforeItem === undefined) {
      insert(insertAt, plainCopy(item), id);
      insertAt += 1;
    }
    // Otherwise `before` listed it and `draft` does not hold it: nothing to edit.
  }
};

const applyToList = (
  draft: unknown[],
  before: readonly unknown[],
  after: readonly unknown[],
): void => {
  const beforeIds = idsOf(before);
  const afterIds = idsOf(after);
  if (beforeIds !== null && afterIds !== null) {
    applyToListById(draft, before, beforeIds, after, afterIds);
    return;
  }
  if (!isEqual(plainCopy(draft), plainCopy(before))) {
    // Items with no id, in a list that is not the one `before` describes:
    // take out what `before` had and `after` lacks, add what `after` gained.
    const gained = [...after];
    for (const item of before) {
      const still = gained.findIndex((candidate) => isEqual(candidate, item));
      if (still !== -1) {
        gained.splice(still, 1);
        continue;
      }
      const index = draft.findIndex((candidate) =>
        isEqual(plainCopy(candidate), item),
      );
      if (index !== -1) {
        draft.splice(index, 1);
      }
    }
    draft.push(...gained.map(plainCopy));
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
    applyToValue(draft[index], before[index], after[index], (value) => {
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
 * Makes to `draft` the edits that turn `before` into `after`. `draft` is
 * edited in place: it is an Immer draft, or the document inside an Automerge
 * change.
 *
 * `draft` may hold more than `before` does: keys `before` never had, and
 * list items `before` never listed. Those stay as they are, so an editor that
 * shows part of a document can write its user's edit to the whole of it.
 *
 * The edits are the smallest this can find, so that two sets of them merge. A
 * field is set or deleted. In a list whose items each have an `id` of their
 * own, an item is found in `draft` by its `id`, and one item is removed,
 * inserted or edited at a time. In any other list the items that changed are
 * edited where they are when their number is the same, and replaced together
 * otherwise. No list or object that both sides hold is replaced whole.
 */
export const applyEdits = (
  draft: Record<string, unknown>,
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>,
): void => {
  for (const key of definedKeys(before)) {
    if (after[key] === undefined && key in draft) {
      delete draft[key];
    }
  }
  for (const key of definedKeys(after)) {
    applyToValue(draft[key], before[key], after[key], (value) => {
      draft[key] = value;
    });
  }
};
