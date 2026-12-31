import { copyNet, copyValue } from "../document/copy-value";
import { deepEqual } from "../document/deep-equal";
import { isObject, keysOf } from "./net-values";
import { diffTexts } from "./text-edits";

import type { SDCPN } from "../types/sdcpn";
import type { NetPatch, NetPath } from "./net-patch";

/** The items of `later` that keep their order from `earlier`: a longest run of them. */
const keysInOrder = (
  earlier: readonly string[],
  later: readonly string[],
): Set<string> => {
  const positions = new Map(earlier.map((key, index) => [key, index]));
  const shared = later.filter((key) => positions.has(key));
  const positionOfShared = shared.map((key) => positions.get(key)!);
  if (
    positionOfShared.every(
      (position, index) =>
        index === 0 || positionOfShared[index - 1]! < position,
    )
  ) {
    return new Set(shared);
  }

  /** For each item, the length of the longest run that ends on it, and the item before it in that run. */
  const lengths = positionOfShared.map(() => 1);
  const previous = positionOfShared.map(() => -1);
  let last = 0;
  for (let index = 1; index < shared.length; index++) {
    for (let before = 0; before < index; before++) {
      if (
        positionOfShared[before]! < positionOfShared[index]! &&
        lengths[before]! + 1 > lengths[index]!
      ) {
        lengths[index] = lengths[before]! + 1;
        previous[index] = before;
      }
    }
    if (lengths[index]! > lengths[last]!) {
      last = index;
    }
  }
  const run = new Set<string>();
  for (let index = last; index !== -1; index = previous[index]!) {
    run.add(shared[index]!);
  }
  return run;
};

/** The fields that hold prose or code, of which two people can edit two parts. */
const textFields: ReadonlySet<string | number> = new Set([
  "code",
  "content",
  "description",
  "expression",
  "lambdaCode",
  "transitionKernelCode",
  "visualizerCode",
]);

/** Whether `path` leads to prose or code. What a host keeps in `metadata` is its own. */
const isText = (path: NetPath): boolean =>
  textFields.has(path.at(-1)!) && !path.includes("metadata");

/**
 * Whether two objects are variants of one another: their `type` says what
 * their `content` is, so the two change together or not at all.
 */
const areOtherVariants = (
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): boolean =>
  before.type !== after.type && "content" in before && "content" in after;

const diffObjects = (
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  path: NetPath,
): NetPatch[] => {
  const removed = Object.keys(before).flatMap((key): NetPatch[] =>
    before[key] !== undefined && after[key] === undefined
      ? [{ op: "remove", path: [...path, key], value: copyValue(before[key]) }]
      : [],
  );
  const written = Object.keys(after).flatMap((key): NetPatch[] => {
    if (after[key] === undefined) {
      return [];
    }
    return before[key] === undefined
      ? [{ op: "add", path: [...path, key], value: copyValue(after[key]) }]
      : // eslint-disable-next-line no-use-before-define -- a value holds objects, which hold values
        diffValues(before[key], after[key], [...path, key]);
  });
  return [...removed, ...written];
};

/** The patches of a list whose items each have a key, in `before` and in `after`. */
const diffKeyedLists = (
  before: ReadonlyMap<string, unknown>,
  after: ReadonlyMap<string, unknown>,
  path: NetPath,
): NetPatch[] => {
  const patches: NetPatch[] = [];
  /** The keys in the order the patches so far leave them. */
  const order = [...before.keys()];
  for (const [key, item] of before) {
    if (!after.has(key)) {
      const index = order.indexOf(key);
      order.splice(index, 1);
      patches.push({
        op: "remove",
        path: [...path, key],
        value: copyValue(item),
        index,
      });
    }
  }
  const inOrder = keysInOrder([...before.keys()], [...after.keys()]);
  let previousKey: string | undefined;
  const nextIndex = () =>
    previousKey === undefined ? 0 : order.indexOf(previousKey) + 1;
  for (const [key, item] of after) {
    if (!before.has(key)) {
      const index = nextIndex();
      order.splice(index, 0, key);
      patches.push({
        op: "add",
        path: [...path, key],
        value: copyValue(item),
        index,
      });
    } else {
      if (!inOrder.has(key)) {
        const from = order.indexOf(key);
        order.splice(from, 1);
        const to = nextIndex();
        order.splice(to, 0, key);
        patches.push({ op: "move", path: [...path, key], from, to });
      }
      patches.push(
        // eslint-disable-next-line no-use-before-define -- as above
        ...diffValues(before.get(key), item, [...path, key]),
      );
    }
    previousKey = key;
  }
  return patches;
};

/**
 * The patches of a list whose items have no key. The items both lists start
 * and end with stay, and the ones between are paired by position.
 */
const diffLists = (
  before: readonly unknown[],
  after: readonly unknown[],
  path: NetPath,
): NetPatch[] => {
  const shorter = Math.min(before.length, after.length);
  let start = 0;
  while (start < shorter && deepEqual(before[start], after[start])) {
    start++;
  }
  let sameAtEnd = 0;
  while (
    sameAtEnd < shorter - start &&
    deepEqual(before.at(-1 - sameAtEnd), after.at(-1 - sameAtEnd))
  ) {
    sameAtEnd++;
  }

  const patches: NetPatch[] = [];
  const paired = shorter - sameAtEnd;
  for (let index = start; index < paired; index++) {
    patches.push(
      // eslint-disable-next-line no-use-before-define -- a list holds values, which hold lists
      ...diffValues(before[index], after[index], [...path, index]),
    );
  }
  // From the last, so that each is where it was when its turn comes.
  for (let index = before.length - sameAtEnd - 1; index >= paired; index--) {
    patches.push({
      op: "remove",
      path: [...path, index],
      value: copyValue(before[index]),
      index,
    });
  }
  for (let index = paired; index < after.length - sameAtEnd; index++) {
    patches.push({
      op: "add",
      path: [...path, index],
      value: copyValue(after[index]),
      index,
    });
  }
  return patches;
};

const byKey = (
  keys: readonly string[],
  list: readonly unknown[],
): Map<string, unknown> =>
  new Map(keys.map((key, index) => [key, list[index]]));

const diffValues = (
  before: unknown,
  after: unknown,
  path: NetPath,
): NetPatch[] => {
  if (before === after) {
    return [];
  }
  if (Array.isArray(before) && Array.isArray(after)) {
    const keysBefore = keysOf(before);
    const keysAfter = keysOf(after);
    return keysBefore !== null && keysAfter !== null
      ? diffKeyedLists(byKey(keysBefore, before), byKey(keysAfter, after), path)
      : diffLists(before, after, path);
  }
  if (isObject(before) && isObject(after) && !areOtherVariants(before, after)) {
    return diffObjects(before, after, path);
  }
  if (typeof before === "string" && typeof after === "string" && isText(path)) {
    return [{ op: "text", path, edits: diffTexts(before, after) }];
  }
  return [
    {
      op: "replace",
      path,
      previous: copyValue(before),
      value: copyValue(after),
    },
  ];
};

/**
 * The patches that turn `before` into `after`: as few and as small as this
 * can find, so that the edits of two people touch the same patch only where
 * they changed the same thing.
 *
 * An item of a list is found by its key: it is added, removed, moved or
 * changed inside. An item without one, such as a row of tokens, is found by
 * its position.
 */
export const diffNets = (before: SDCPN, after: SDCPN): NetPatch[] =>
  diffObjects(before, after, []);

/**
 * The patches that `edit` makes to `net`, which is left as it is. `edit`
 * writes on a plain copy, in any way that is convenient: what counts is how
 * the copy differs afterwards.
 */
export const editNet = (
  net: SDCPN,
  edit: (draft: SDCPN) => void,
): NetPatch[] => {
  const draft = copyNet(net);
  edit(draft);
  return diffNets(net, draft);
};
