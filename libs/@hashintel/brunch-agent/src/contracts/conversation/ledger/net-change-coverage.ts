/**
 * Which recorded net changes a reflection names, and the list of those none
 * does, in the one shape the commit receipt and the end-of-turn signal share.
 */

import * as v from "valibot";

import { namesId, storedIdForms } from "../../hosts/petrinaut/net-element-ids";
import { netElementKinds } from "../../hosts/petrinaut/petrinaut-tool-effects";
import {
  isSameElement,
  netElementKey,
  parentChainOf,
  recordedChangeKinds,
  recordedNetChanges,
  type RecordedElementChange,
  type RecordedNetChange,
  type RecordedUnestablishedChange,
  type ScopedNetElement,
} from "../../hosts/petrinaut/recorded-net-changes";
import { turnIdsOf } from "./turns";

import type { NetElement } from "../../hosts/petrinaut/net-element-lookup";
import type { LedgerHistory } from "./commits";
import type { ReflectionRecord } from "./projection/records";

export interface NetChangeCoverage {
  readonly named: readonly RecordedNetChange[];
  readonly unexplained: readonly RecordedNetChange[];
}

/**
 * Whether a reflection names a change, given the conversation's turns. It
 * does when it was recorded in the change's turn or a later one and one of its
 * addresses names the ID of the element or of any parent along the chain
 * Petrinaut stores it on: an arc's transition, a type element's type, the
 * component either sits in. An address carries only an ID, so where elements
 * of two kinds share it, the reflection names changes to both; the changes
 * keep their own kind, so no net is needed and a removed element is matched
 * too. A change with no established element is named by none.
 */
export const reflectionNamesChangeWith = (options: {
  /** Turn IDs in conversation order. */
  readonly turns: readonly string[];
}): ((reflection: ReflectionRecord, change: RecordedNetChange) => boolean) => {
  const order = new Map(options.turns.map((id, index) => [id, index]));
  const positionOf = (turnId: string | undefined) =>
    turnId === undefined ? -1 : (order.get(turnId) ?? -1);
  return (reflection, change) => {
    const { element } = change;
    if (element === undefined) return false;
    const via = [element, ...parentChainOf(change.parent)];
    return (
      positionOf(reflection.turn === "" ? undefined : reflection.turn) >=
        positionOf(change.turn?.id) &&
      (reflection.netElements ?? []).some((address) =>
        via.some((candidate) => namesId(address.id, candidate.id)),
      )
    );
  };
};

/**
 * Split changes into those a reflection names, by `reflectionNamesChangeWith`,
 * and those none does.
 */
export const netChangeCoverage = (input: {
  readonly changes: readonly RecordedNetChange[];
  readonly reflections: readonly ReflectionRecord[];
  /** Turn IDs in conversation order. */
  readonly turns: readonly string[];
}): NetChangeCoverage => {
  const namesChange = reflectionNamesChangeWith({ turns: input.turns });
  const isNamed = (change: RecordedNetChange) =>
    input.reflections.some((reflection) => namesChange(reflection, change));
  const named: RecordedNetChange[] = [];
  const unexplained: RecordedNetChange[] = [];
  for (const change of input.changes)
    (isNamed(change) ? named : unexplained).push(change);
  return { named, unexplained };
};

/**
 * The changes to one element that no reflection names by coverage's rule:
 * what a basis answer showing earlier reflections for it reports as carrying
 * no recorded reasoning. A type element given with its type is the one stored
 * on that type.
 */
export const unexplainedChangesTo = (input: {
  readonly element: ScopedNetElement;
  readonly changes: readonly RecordedNetChange[];
  readonly reflections: readonly ReflectionRecord[];
  /** Turn IDs in conversation order. */
  readonly turns: readonly string[];
}): RecordedElementChange[] =>
  netChangeCoverage({
    changes: input.changes.filter(
      (change) =>
        change.element !== undefined &&
        isSameElement(input.element, change.element, change.parent),
    ),
    reflections: input.reflections,
    turns: input.turns,
  }).unexplained.filter(
    (change): change is RecordedElementChange => change.element !== undefined,
  );

const unexplainedElementSchema = v.object({
  kind: v.picklist(netElementKinds),
  id: v.string(),
  name: v.optional(v.string()),
  /** What happened to the element; absent when it is listed only for what is stored on it. */
  change: v.optional(v.picklist(recordedChangeKinds)),
  /** For a transition: how many of its arcs were changed and are unexplained. */
  arcs: v.optional(v.number()),
  /** The IDs of the arcs `arcs` counts. */
  arcIds: v.optional(v.array(v.string())),
  /** For a type: how many of its elements were changed and are unexplained. */
  typeElements: v.optional(v.number()),
  /** The IDs of the elements `typeElements` counts. */
  typeElementIds: v.optional(v.array(v.string())),
});

/** A change whose elements history can't establish, by its call. */
const unexplainedCallSchema = v.object({
  operation: v.string(),
  toolCallId: v.string(),
});

/**
 * Net elements a turn changed that no reflection names, as a commit's receipt
 * and the end-of-turn signal both give them. An element stored on a parent is
 * counted under it rather than listed, with its ID beside the count: an arc
 * under its transition, a type element under its type.
 */
export const unexplainedChangesSchema = v.array(
  v.union([unexplainedElementSchema, unexplainedCallSchema]),
);

export type UnexplainedChanges = v.InferOutput<typeof unexplainedChangesSchema>;

type UnexplainedElement = v.InferOutput<typeof unexplainedElementSchema>;

const arcFields = { count: "arcs", ids: "arcIds" } as const;
const typeElementFields = {
  count: "typeElements",
  ids: "typeElementIds",
} as const;
type CountFields = typeof arcFields | typeof typeElementFields;

/** The fields of its parent's entry that count an element stored on a parent and give its ID. */
const countFieldsOf = (kind: NetElement["kind"]): CountFields | undefined =>
  kind === "arc"
    ? arcFields
    : kind === "typeElement"
      ? typeElementFields
      : undefined;

/**
 * One element changed several times in a turn is listed once, by where it
 * ended: removed if it is gone, added if it is in the net and new to the
 * turn, else updated. One added and removed again is listed as removed, so
 * its changes stay listed.
 */
const endedAs = (
  first: RecordedElementChange["change"],
  last: RecordedElementChange["change"],
): RecordedElementChange["change"] =>
  last === "removed" ? "removed" : first === "added" ? "added" : "updated";

/** The list a receipt or the end-of-turn signal gives for unexplained changes. */
export const unexplainedChangesOf = (
  changes: readonly RecordedNetChange[],
): UnexplainedChanges => {
  const elements = new Map<string, UnexplainedElement>();
  /** By parent key, then its count fields: the IDs of the elements counted there. */
  const counted = new Map<string, Map<CountFields, Set<string>>>();
  /** By call ID. */
  const calls = new Map<string, v.InferOutput<typeof unexplainedCallSchema>>();
  /** By element key: the first change the turn made to it. */
  const firstChanges = new Map<string, RecordedElementChange["change"]>();
  const listed = (
    element: NetElement,
    name: string | undefined,
  ): UnexplainedElement => {
    const key = netElementKey({ element });
    const existing = elements.get(key);
    if (existing !== undefined) return existing;
    const created: UnexplainedElement = {
      kind: element.kind,
      id: element.id,
      ...(name === undefined ? {} : { name }),
    };
    elements.set(key, created);
    return created;
  };
  for (const change of changes) {
    if (change.element === undefined) {
      if (!calls.has(change.toolCallId))
        calls.set(change.toolCallId, {
          operation: change.operation,
          toolCallId: change.toolCallId,
        });
      continue;
    }
    const fields = countFieldsOf(change.element.kind);
    if (fields !== undefined && change.parent !== undefined) {
      const key = netElementKey({
        element: listed(change.parent, change.parent.name),
      });
      const byField = counted.get(key) ?? new Map<CountFields, Set<string>>();
      const ids = byField.get(fields) ?? new Set<string>();
      ids.add(change.element.id);
      byField.set(fields, ids);
      counted.set(key, byField);
      continue;
    }
    const key = netElementKey({ element: change.element });
    const entry = listed(change.element, change.name);
    const first = firstChanges.get(key) ?? change.change;
    firstChanges.set(key, first);
    elements.set(key, {
      ...entry,
      ...(change.name === undefined || entry.name !== undefined
        ? {}
        : { name: change.name }),
      change: endedAs(first, change.change),
    });
  }
  return [
    ...[...elements].map(([key, entry]) => {
      const withCounts: UnexplainedElement = { ...entry };
      for (const [fields, ids] of counted.get(key) ?? []) {
        withCounts[fields.count] = ids.size;
        withCounts[fields.ids] = [...ids];
      }
      return withCounts;
    }),
    ...calls.values(),
  ];
};

/**
 * Whether a list stands for a change, as a test made once for the list. An
 * entry stands for a change by its element, its call, or, for an element
 * stored on a parent, the parent's entry when it gives the element's ID; a
 * count alone stands for no element. An entry stands for its own element only
 * when it gives that element's change: a parent listed only for what is
 * stored on it covers those elements, not a change to itself.
 */
export const listsChange = (
  list: UnexplainedChanges,
): ((change: RecordedNetChange) => boolean) => {
  // Indexed once, so matching many changes converts each listed ID once.
  const calls = new Set<string>();
  const changedElements = new Set<string>();
  /** By a key for the parent and the field giving the IDs: the IDs stored on it that the list gives. */
  const storedOnParents = new Map<string, Set<string>>();
  const storedOnKey = (parentKey: string, fields: CountFields) =>
    `${parentKey}\u0000${fields.ids}`;
  for (const entry of list) {
    if (!("kind" in entry)) {
      calls.add(entry.toolCallId);
      continue;
    }
    const entryKeys = new Set(
      [...storedIdForms(entry.id)].map((id) =>
        netElementKey({ element: { kind: entry.kind, id } }),
      ),
    );
    if (entry.change !== undefined)
      for (const key of entryKeys) changedElements.add(key);
    for (const fields of [arcFields, typeElementFields]) {
      const ids = entry[fields.ids];
      if (ids === undefined) continue;
      const storedIds = new Set<string>();
      for (const id of ids)
        for (const form of storedIdForms(id)) storedIds.add(form);
      for (const entryKey of entryKeys) {
        const key = storedOnKey(entryKey, fields);
        const stored = storedOnParents.get(key) ?? new Set<string>();
        for (const id of storedIds) stored.add(id);
        storedOnParents.set(key, stored);
      }
    }
  }
  return (change) => {
    const { element } = change;
    if (element === undefined) return calls.has(change.toolCallId);
    const fields = countFieldsOf(element.kind);
    if (fields !== undefined && change.parent !== undefined)
      return (
        storedOnParents
          .get(storedOnKey(netElementKey({ element: change.parent }), fields))
          ?.has(element.id) ?? false
      );
    return changedElements.has(netElementKey({ element }));
  };
};

/** History up to a tool call, without it or anything after it. */
export const historyBeforeCall = (
  history: LedgerHistory,
  toolCallId: string,
): LedgerHistory => {
  const holds = (part: unknown) =>
    typeof part === "object" &&
    part !== null &&
    "toolCallId" in part &&
    part.toolCallId === toolCallId;
  const index = history.messages.findIndex((message) =>
    message.parts.some(holds),
  );
  const message = history.messages[index];
  if (message === undefined) return history;
  return {
    messages: [
      ...history.messages.slice(0, index),
      {
        ...message,
        parts: message.parts.slice(0, message.parts.findIndex(holds)),
      },
    ],
  };
};

/**
 * What a commit's receipt lists: the changes of its turn, settled before it,
 * that no reflection names, counting its own. A change still running beside
 * the commit has no result yet, so the end of the turn lists it instead.
 */
export const receiptUnexplainedChanges = (input: {
  readonly history: LedgerHistory;
  readonly toolCallId: string;
  readonly reflections: readonly ReflectionRecord[];
  readonly turnId: string | undefined;
}): UnexplainedChanges =>
  unexplainedChangesOf(
    turnUnexplainedChanges({
      history: historyBeforeCall(input.history, input.toolCallId),
      reflections: input.reflections,
      turnId: input.turnId,
    }),
  );

/** The unexplained changes of one turn among those history records, given the Ledger's reflections. */
export const turnUnexplainedChanges = (input: {
  readonly history: LedgerHistory;
  readonly reflections: readonly ReflectionRecord[];
  /** Absent for changes made before any turn opened. */
  readonly turnId: string | undefined;
}): (RecordedElementChange | RecordedUnestablishedChange)[] =>
  turnUnexplainedAmong({
    changes: recordedNetChanges(input.history),
    reflections: input.reflections,
    turnId: input.turnId,
    turns: turnIdsOf(input.history),
  });

/** `turnUnexplainedChanges` over changes already derived from history. */
export const turnUnexplainedAmong = (input: {
  readonly changes: readonly RecordedNetChange[];
  readonly reflections: readonly ReflectionRecord[];
  readonly turnId: string | undefined;
  /** Turn IDs in conversation order. */
  readonly turns: readonly string[];
}): (RecordedElementChange | RecordedUnestablishedChange)[] => [
  ...netChangeCoverage({
    changes: input.changes.filter((change) => change.turn?.id === input.turnId),
    reflections: input.reflections,
    turns: input.turns,
  }).unexplained,
];
