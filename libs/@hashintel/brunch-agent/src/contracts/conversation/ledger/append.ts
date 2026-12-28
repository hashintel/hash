import * as v from "valibot";

import { obligationSchema } from "./construction/obligations";
import { reflectionSchema } from "./construction/reflections";
import { claimEdges, claimSchemaWith } from "./elicitation/claims";
import {
  entitySchemaWith,
  entityUpdateSchemaWith,
} from "./elicitation/entities";
import {
  originSchema,
  recordedStatusSchema,
  statusSchema,
  type EpistemicSchemas,
} from "./shared/epistemics";
import { entityIdGrammar } from "./shared/references";

import type { EntityKind } from "./elicitation/entity-kinds";

const entityUpdateRouteSchema = v.pipe(
  v.string(),
  v.regex(new RegExp(`^entity/update/${entityIdGrammar}$`)),
  // The regex guarantees the template-literal shape; the cast restores it for discrimination.
  v.transform((route) => route as `entity/update/e${number}`),
  v.description(
    "entity/update/<existing entity ID>, such as entity/update/e45.",
  ),
);

const ledgerEntrySchemaWith = (epistemics: EpistemicSchemas) =>
  v.pipe(
    v.union([
      v.strictTuple([v.literal("entity/create"), entitySchemaWith(epistemics)]),
      v.strictTuple([
        entityUpdateRouteSchema,
        entityUpdateSchemaWith(epistemics),
      ]),
      v.strictTuple([v.literal("claim/create"), claimSchemaWith(epistemics)]),
      v.strictTuple([v.literal("reflection/create"), reflectionSchema]),
      v.strictTuple([v.literal("obligation/create"), obligationSchema]),
    ]),
    v.description(
      "Exactly two members: [route, payload]. The route names the record type, the operation and, for updates, the target address. Do not add an ID, index or turn member.",
    ),
  );

type LedgerEntry = v.InferOutput<ReturnType<typeof ledgerEntrySchemaWith>>;

type RecordType = "entity" | "claim" | "obligation";

const article: Record<RecordType, string> = {
  entity: "an entity",
  claim: "a claim",
  obligation: "an obligation",
};

/** The first misdirected `$index` reference, described so the model can correct it. */
const localReferenceProblem = (entries: LedgerEntry[]): string | undefined => {
  const problem = (
    reference: string,
    recordType: RecordType,
    at: string,
    before?: number,
  ) => {
    if (!reference.startsWith("$")) return undefined;
    const index = Number(reference.slice(1));
    const target = entries[index]?.[0];
    const expected =
      before !== undefined ? "an earlier claim" : article[recordType];
    if (target === undefined)
      return `${at} references ${reference}, but the queue has ${entries.length} entries ($0 to $${entries.length - 1}); expected ${expected}.`;
    if (
      !target.startsWith(`${recordType}/`) ||
      (before !== undefined && index >= before)
    )
      return `${at} references ${reference}, which is entries[${index}] (${target}); expected ${expected}. $index counts every entry in this queue, whatever its route.`;
    return undefined;
  };

  for (const [index, [route, payload]] of entries.entries()) {
    const at = (field: string) => `entries[${index}] (${route}) ${field}`;
    const references: [string[] | undefined, RecordType, string][] =
      route === "claim/create"
        ? [
            [payload.entities, "entity", "entities"],
            ...claimEdges.map(
              (edge): [string[] | undefined, "claim", string] => [
                payload[edge],
                "claim",
                edge,
              ],
            ),
          ]
        : route === "reflection/create"
          ? [
              [payload.claims, "claim", "claims"],
              [payload.entities, "entity", "entities"],
              [payload.discharges, "obligation", "discharges"],
            ]
          : route === "obligation/create"
            ? [
                [payload.claims, "claim", "claims"],
                [payload.entities, "entity", "entities"],
              ]
            : [];
    for (const [list, recordType, field] of references)
      for (const reference of list ?? []) {
        const found = problem(
          reference,
          recordType,
          at(field),
          route === "claim/create" && recordType === "claim"
            ? index
            : undefined,
        );
        if (found !== undefined) return found;
      }
  }
  return undefined;
};

const appendSchemaWith = (epistemics: EpistemicSchemas) =>
  v.pipe(
    v.strictObject({
      entries: v.pipe(
        v.array(ledgerEntrySchemaWith(epistemics)),
        v.rawCheck(({ dataset, addIssue }) => {
          if (!dataset.typed) return;
          const message = localReferenceProblem(dataset.value);
          if (message !== undefined) addIssue({ message });
        }),
        v.description(
          "An ordered queue of [route, payload] tuples. $index references the zero-based position in this entire queue, never a per-kind index. References may target any matching entry, but a claim's references to other claims must target earlier ones. Empty queues are allowed.",
        ),
      ),
      endTurn: v.optional(
        v.pipe(
          v.boolean(),
          v.description(
            "True when this call closes the exchange. The turn then ends without another response, but only if the batch is recorded and the turn already has a reply; a refused batch leaves it open for its repair.",
          ),
        ),
      ),
    }),
    v.description(
      "One append-only Ledger batch. The system supplies new record IDs, turns and change provenance. Address updates by their system-issued ID in the route; use existing IDs or $index references in relationship fields. Every committed batch stays in the Ledger's log; its map shows the current records.",
    ),
  );

/**
 * The schema of a new Ledger batch whose entries describe origin with
 * `origin`. It accepts exactly the batches {@link ledgerAppendSchema} does;
 * only the descriptions a model reads differ.
 */
export const ledgerAppendSchemaWith = ({
  origin,
}: {
  origin: typeof originSchema;
}) => appendSchemaWith({ origin, status: statusSchema });

export const ledgerAppendSchema = ledgerAppendSchemaWith({
  origin: originSchema,
});

/**
 * What the fold accepts of a recorded batch, once {@link readRecordedLedgerAppend}
 * has read it: every batch a new call may contain, and the `conflicted`
 * entries earlier conversations recorded.
 */
export const recordedLedgerAppendSchema = appendSchemaWith({
  origin: originSchema,
  status: recordedStatusSchema,
});

export type LedgerAppend = v.InferOutput<typeof ledgerAppendSchema>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isList = (value: unknown): value is unknown[] => Array.isArray(value);

const withoutKind = (address: unknown): unknown => {
  if (!isRecord(address)) {
    return address;
  }
  const { kind: _kind, ...rest } = address;
  return rest;
};

/** Rewrites each entry's payload, leaving whatever isn't an entry with one. */
const mapPayloads = (
  input: unknown,
  read: (
    route: unknown,
    payload: Record<string, unknown>,
  ) => Record<string, unknown>,
): unknown =>
  isRecord(input) && isList(input.entries)
    ? {
        ...input,
        entries: input.entries.map((entry) => {
          if (!isList(entry)) return entry;
          const [route, payload, ...rest] = entry;
          return isRecord(payload)
            ? [route, read(route, payload), ...rest]
            : entry;
        }),
      }
    : input;

/**
 * A batch as the model wrote it, with each net element its reflections name
 * addressed by ID alone. An address names its element by ID, so a kind beside
 * the ID is dropped here, before the batch meets {@link ledgerAppendSchema},
 * which has no kind: a call that sends one is recorded as if it had not. Takes
 * whatever was written, so it reads no more of the shape than those addresses
 * and leaves the rest for the schema to judge.
 */
export const withoutNetElementKinds = (input: unknown): unknown =>
  mapPayloads(input, (route, payload) =>
    route === "reflection/create" && isList(payload.netElements)
      ? {
          ...payload,
          netElements: payload.netElements.map(withoutKind),
        }
      : payload,
  );

/** Each retired entity kind conversations recorded, with the kind that now covers it. */
const retiredKinds: ReadonlyMap<unknown, EntityKind> = new Map([
  ["threshold", "constraint"],
  ["limit", "constraint"],
  ["direction", "objective"],
  ["target", "objective"],
  ["optimum", "lever"],
  ["externality", "metric"],
  ["flow", "sequence"],
  ["actor", "person"],
  ["location", "resource"],
]);

/**
 * A batch as a conversation recorded it, as {@link recordedLedgerAppendSchema}
 * takes it: without net element kinds, with each retired entity kind under the
 * name that now covers it, and with `stated` for a superseding claim recorded
 * without an origin. Only for recorded calls: a new call that uses a retired
 * kind or omits that origin is refused, so the model learns what is current.
 */
export const readRecordedLedgerAppend = (input: unknown): unknown =>
  mapPayloads(withoutNetElementKinds(input), (route, payload) => {
    if (route === "claim/create" && isList(payload.supersedes)) {
      const { supersedes, ...claim } = payload;
      return supersedes.length === 0 ? claim : { origin: "stated", ...payload };
    }
    if (route !== "entity/create" && !v.is(entityUpdateRouteSchema, route))
      return payload;
    const kind = retiredKinds.get(payload.kind);
    return kind === undefined ? payload : { ...payload, kind };
  });

/**
 * How many net element addresses in a batch, as the model wrote it or a
 * conversation recorded it, carry a kind that {@link withoutNetElementKinds}
 * drops.
 */
export const droppedAddressKinds = (input: unknown): number => {
  if (!isRecord(input) || !isList(input.entries)) {
    return 0;
  }
  let count = 0;
  for (const entry of input.entries) {
    if (!isList(entry)) {
      continue;
    }
    const [route, payload] = entry;
    if (
      route === "reflection/create" &&
      isRecord(payload) &&
      isList(payload.netElements)
    ) {
      for (const address of payload.netElements) {
        if (isRecord(address) && "kind" in address) {
          count += 1;
        }
      }
    }
  }
  return count;
};
