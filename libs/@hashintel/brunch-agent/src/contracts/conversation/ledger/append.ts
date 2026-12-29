import * as v from "valibot";

import { obligationSchema } from "./construction/obligations";
import { reflectionSchema } from "./construction/reflections";
import { claimSchemaWith } from "./elicitation/claims";
import {
  entitySchemaWith,
  entityUpdateSchemaWith,
} from "./elicitation/entities";
import { originSchema } from "./shared/epistemics";
import { entityIdGrammar } from "./shared/references";

const entityUpdateRouteSchema = v.pipe(
  v.string(),
  v.regex(new RegExp(`^entity/update/${entityIdGrammar}$`)),
  // The regex guarantees the template-literal shape; the cast restores it for discrimination.
  v.transform((route) => route as `entity/update/e${number}`),
  v.description(
    "entity/update/<existing entity ID>, such as entity/update/e45.",
  ),
);

const ledgerEntryRoutesWith = ({ origin }: { origin: typeof originSchema }) =>
  [
    v.strictTuple([v.literal("entity/create"), entitySchemaWith({ origin })]),
    v.strictTuple([
      entityUpdateRouteSchema,
      entityUpdateSchemaWith({ origin }),
    ]),
    v.strictTuple([v.literal("claim/create"), claimSchemaWith({ origin })]),
    v.strictTuple([v.literal("reflection/create"), reflectionSchema]),
    v.strictTuple([v.literal("obligation/create"), obligationSchema]),
  ] as const;

type LedgerEntryRoutes = ReturnType<typeof ledgerEntryRoutesWith>;

const ledgerEntrySchemaWith = (routes: LedgerEntryRoutes) =>
  v.pipe(
    v.union(routes),
    v.description(
      "Exactly two members: [route, payload]. The route names the record type, the operation and, for updates, the target address. Do not add an ID, index or turn member.",
    ),
  );

export const ledgerEntrySchema = ledgerEntrySchemaWith(
  ledgerEntryRoutesWith({ origin: originSchema }),
);

export type LedgerEntry = v.InferOutput<typeof ledgerEntrySchema>;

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
            [payload.supersedes, "claim", "supersedes"],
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
          field === "supersedes" ? index : undefined,
        );
        if (found !== undefined) return found;
      }
  }
  return undefined;
};

const appendSchemaRoutes = new WeakMap<object, LedgerEntryRoutes>();

/**
 * A Ledger batch schema whose entries describe origin with `origin`. It
 * accepts exactly the batches {@link ledgerAppendSchema} does; only the
 * descriptions a model reads differ.
 */
export const ledgerAppendSchemaWith = ({
  origin,
}: {
  origin: typeof originSchema;
}) => {
  const routes = ledgerEntryRoutesWith({ origin });
  const schema = v.pipe(
    v.strictObject({
      entries: v.pipe(
        v.array(ledgerEntrySchemaWith(routes)),
        v.rawCheck(({ dataset, addIssue }) => {
          if (!dataset.typed) return;
          const message = localReferenceProblem(dataset.value);
          if (message !== undefined) addIssue({ message });
        }),
        v.description(
          "An ordered queue of [route, payload] tuples. $index references the zero-based position in this entire queue, never a per-kind index. References may target any matching entry; supersedes must target an earlier claim. Empty queues are allowed.",
        ),
      ),
      endTurn: v.optional(
        v.pipe(
          v.boolean(),
          v.description(
            "True when this call closes the exchange: once the batch is recorded, the turn ends without another response. A refused batch leaves the turn open for its repair.",
          ),
        ),
      ),
    }),
    v.description(
      "One append-only Ledger batch. The system supplies new record IDs, turns and change provenance. Address updates by their system-issued ID in the route; use existing IDs or $index references in relationship fields. Every committed batch stays in the Ledger's log; its map shows the current records.",
    ),
  );
  appendSchemaRoutes.set(schema, routes);
  return schema;
};

export const ledgerAppendSchema = ledgerAppendSchemaWith({
  origin: originSchema,
});

export type LedgerAppend = v.InferOutput<typeof ledgerAppendSchema>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isList = (value: unknown): value is unknown[] => Array.isArray(value);

const readRecordedAddress = (address: unknown): unknown => {
  if (!isRecord(address)) {
    return address;
  }
  const { kind: _kind, ...rest } = address;
  return rest;
};

const readRecordedEntry = (entry: unknown): unknown => {
  if (!isList(entry)) {
    return entry;
  }
  const [route, payload, ...rest] = entry;
  return route === "reflection/create" &&
    isRecord(payload) &&
    isList(payload.netElements)
    ? [
        route,
        {
          ...payload,
          netElements: payload.netElements.map(readRecordedAddress),
        },
        ...rest,
      ]
    : entry;
};

/**
 * A batch as the model wrote it or a conversation recorded it, with each net
 * element its reflections name addressed by ID alone. An address names its
 * element by ID, so a kind beside the ID is dropped here, before the batch
 * meets {@link ledgerAppendSchema}, which has no kind: a new call that sends
 * one is recorded as if it had not, and conversations recorded while
 * addresses carried a kind still fold. Takes whatever was written, so it
 * reads no more of the shape than those addresses and leaves the rest for the
 * schema to judge.
 */
export const readRecordedLedgerAppend = (input: unknown): unknown =>
  isRecord(input) && isList(input.entries)
    ? { ...input, entries: input.entries.map(readRecordedEntry) }
    : input;

/**
 * How many net element addresses in a batch, as the model wrote it or a
 * conversation recorded it, carry a kind that {@link readRecordedLedgerAppend}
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

/** The note a receipt carries when the call's addresses carried kinds. */
export const droppedKindsNote = (count: number) =>
  `Ignored the kind on ${count} net element ${count === 1 ? "address" : "addresses"}: an address names its element by ID alone, so give only the ID.`;

/** What a Ledger batch refusal reports of one issue. */
export type LedgerAppendIssue = {
  readonly message: string;
  readonly path?: readonly v.IssuePathItem[];
};

const entryIssuesWith =
  (routes: LedgerEntryRoutes) =>
  (issue: v.BaseIssue<unknown>): LedgerAppendIssue[] => {
    const entry = issue.input;
    const path = issue.path;
    if (
      issue.type !== "union" ||
      path?.length !== 2 ||
      path[0].key !== "entries" ||
      !Array.isArray(entry)
    ) {
      return [issue];
    }
    const route: unknown = entry[0];
    const matched = routes.filter((tuple) => v.is(tuple.items[0], route));
    const nested: v.BaseIssue<unknown>[] =
      matched.length > 0
        ? matched.flatMap((tuple) => v.safeParse(tuple, entry).issues ?? [])
        : (issue.issues ?? []).filter(
            (routeIssue) =>
              routeIssue.path?.length === 1 && routeIssue.path[0].key === 0,
          );
    return nested.length === 0
      ? [issue]
      : nested.map(({ message, path: nestedPath }) => ({
          message,
          path: [...path, ...(nestedPath ?? [])],
        }));
  };

/**
 * Normalize and validate one Ledger batch against `appendSchema` (defaulting
 * to {@link ledgerAppendSchema}): legacy net-element address kinds are dropped
 * before the schema judges the batch, and an entry refused by the route union
 * is reported by the fields its route's payload got wrong (or each tuple's
 * route issue when the route is unknown).
 */
export const safeParseLedgerAppend = (
  input: unknown,
  appendSchema: typeof ledgerAppendSchema = ledgerAppendSchema,
):
  | { readonly success: true; readonly output: LedgerAppend }
  | {
      readonly success: false;
      readonly issues: readonly LedgerAppendIssue[];
    } => {
  const routes = appendSchemaRoutes.get(appendSchema);
  if (routes === undefined) {
    throw new Error(
      "safeParseLedgerAppend requires a schema created by ledgerAppendSchemaWith.",
    );
  }
  const parsed = v.safeParse(appendSchema, readRecordedLedgerAppend(input));
  if (parsed.success) {
    return { success: true, output: parsed.output };
  }
  return {
    success: false,
    issues: parsed.issues.flatMap(entryIssuesWith(routes)),
  };
};
