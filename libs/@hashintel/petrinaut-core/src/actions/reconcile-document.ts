import type { SDCPN } from "../types/sdcpn";

type JsonRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is JsonRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const copyOf = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(copyOf);
  }
  if (isRecord(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, member]) => [key, copyOf(member)]),
    );
  }
  return value;
};

/**
 * A copy of the document that shares nothing with it. A mutation is handed a
 * draft of the document, which a function that returns a new document cannot
 * be given: the copy is what it reads instead.
 */
export const snapshotDocument = (sdcpn: SDCPN): SDCPN => copyOf(sdcpn) as SDCPN;

const hasSameKeys = (first: JsonRecord, second: JsonRecord): boolean => {
  const keys = Object.keys(first);
  return (
    keys.length === Object.keys(second).length &&
    keys.every((key) => Object.hasOwn(second, key))
  );
};

/**
 * Writes into `target[key]` what turns `before` into `after`. Where both are
 * lists of one length or records of the same keys, only the members that
 * differ are written. Anything else is replaced whole, a record that gained
 * or lost a key included, so its keys keep the order `after` gives them.
 */
const reconcileMember = (
  target: JsonRecord | unknown[],
  key: string | number,
  before: unknown,
  after: unknown,
): void => {
  if (before === after) {
    return;
  }
  // A list is written by index as a record is by key.
  const holder = target as JsonRecord;
  const held = holder[key];
  if (
    Array.isArray(before) &&
    Array.isArray(after) &&
    Array.isArray(held) &&
    before.length === after.length
  ) {
    for (const [index, member] of after.entries()) {
      reconcileMember(held, index, before[index], member);
    }
    return;
  }
  if (
    isRecord(before) &&
    isRecord(after) &&
    isRecord(held) &&
    hasSameKeys(before, after)
  ) {
    for (const [memberKey, member] of Object.entries(after)) {
      reconcileMember(held, memberKey, before[memberKey], member);
    }
    return;
  }
  holder[key] = after;
};

/**
 * Makes the draft `sdcpn` hold what `after` holds, by the fewest writes.
 * `before` is the snapshot of the draft that `after` was derived from: where
 * the two agree, the draft is left untouched, so the change a handle records
 * names what differs and nothing else.
 */
export const reconcileDocument = (
  sdcpn: SDCPN,
  before: SDCPN,
  after: SDCPN,
): void => {
  const draft = sdcpn as JsonRecord;
  const previous = before as JsonRecord;
  const next = after as JsonRecord;
  for (const key of Object.keys(previous)) {
    if (!Object.hasOwn(next, key)) {
      delete draft[key];
    }
  }
  for (const [key, member] of Object.entries(next)) {
    reconcileMember(
      draft,
      key,
      Object.hasOwn(previous, key) ? previous[key] : undefined,
      member,
    );
  }
};
