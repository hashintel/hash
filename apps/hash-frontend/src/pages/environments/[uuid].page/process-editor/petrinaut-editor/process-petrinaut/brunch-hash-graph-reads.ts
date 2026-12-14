import { useApolloClient } from "@apollo/client";
import { useEffect, useMemo, useRef } from "react";

import { type QueryTemporalAxes } from "@blockprotocol/graph";
import { getEntities, getRoots } from "@blockprotocol/graph/stdlib";
import {
  type ClosedMultiEntityType,
  type EntityId,
  type VersionedUrl,
  type WebId,
  extractBaseUrl,
  extractDraftIdFromEntityId,
  extractWebIdFromEntityId,
  isOwnedOntologyElementMetadata,
} from "@blockprotocol/type-system";
import {
  brunchTools,
  type HashEntityCountInput,
  type HashEntityCountJoinResult,
  type HashEntityCountResult,
  type HashEntityReadInput,
  type HashEntityReadOversized,
  type HashEntityReadResult,
  type HashEntityTypeReadInput,
  type HashEntityTypeReadOversized,
  type HashEntityTypeReadResult,
  type HashJoinEndpointAnchor,
  type HashJoinEntity,
  type HashJoinGraph,
  type HashJoinTypeSelector,
  type HashReadFailure,
  type HashReadOversized,
  type HashWebReadResult,
  type HashWebScope,
  hashBaseEntityId,
  hashEntityReadDefaultLimit,
  hashEntityReadDefaultTraversalDepth,
  hashEntityReadMaxPayloadBytes,
  hashEntityReadPageFields,
  hashEntityTypeReadDefaultLimit,
  hashEntityTypeReadLatestOnly,
  hashEntityTypeReadPageFields,
  hashEntityTypeSelectorKind,
  hashPropertyBaseUrl,
  hashPropertySlug,
  hashReadFieldList,
  hashReadLabelPreviewLength,
  parseHashEntityCountInput,
  parseHashEntityReadInput,
  parseHashEntityTypeReadInput,
  parseHashWebReadInput,
  runHashEntityJoinCount,
} from "@hashintel/brunch-agent";
import {
  deserializeQueryEntitySubgraphResponse,
  getClosedMultiEntityTypeFromMap,
  type HashEntity,
  type QueryEntitySubgraphRequest,
} from "@local/hash-graph-sdk/entity";
import { generateEntityLabel } from "@local/hash-isomorphic-utils/generate-entity-label";
import {
  currentTimeInstantTemporalAxes,
  generateEntityEditionFilter,
  generateEntityIdFilter,
  pageOrNotificationNotArchivedFilter,
} from "@local/hash-isomorphic-utils/graph-queries";
import { queryEntitySubgraphQuery } from "@local/hash-isomorphic-utils/graphql/queries/entity.queries";
import { systemPropertyTypes } from "@local/hash-isomorphic-utils/ontology-type-ids";

import { summarizeEntitiesQuery } from "../../../../../../graphql/queries/knowledge/entity.queries";
import { queryEntityTypesQuery } from "../../../../../../graphql/queries/ontology/entity-type.queries";
import { useAuthInfo } from "../../../../../shared/auth-info-context";

import type {
  QueryEntitySubgraphQuery,
  QueryEntitySubgraphQueryVariables,
  QueryEntityTypesQuery,
  QueryEntityTypesQueryVariables,
  SummarizeEntitiesQuery,
  SummarizeEntitiesQueryVariables,
} from "../../../../../../graphql/api-types.gen";
import type { User } from "../../../../../../lib/user-and-org";
import type { PetrinautAiAutomaticTool } from "@hashintel/brunch-agent/ui";
import type {
  EntityQueryCursor,
  EntityTraversalEdge,
  EntityTraversalPath,
  Filter,
} from "@local/hash-graph-client";
import type { ClosedMultiEntityTypesRootMap } from "@local/hash-graph-sdk/ontology";

const anyOf = (filters: Filter[]): Filter[] =>
  filters.length === 0 ? [] : [{ any: filters }];

/**
 * Entities of any of these types: a title matches every type with that title
 * at any version; a type base URL matches all versions of that type; a
 * published versioned type URL matches that version only.
 */
const entityTypesFilter = (entityTypes: readonly string[] = []): Filter[] =>
  anyOf(
    entityTypes.map((type) => ({
      equal: [
        { path: ["type", hashEntityTypeSelectorKind(type)] },
        { parameter: type },
      ],
    })),
  );

/**
 * Entities whose properties hold every one of these values exactly, each
 * property named by its base URL, or by a versioned id reduced to one: an
 * entity's properties are keyed by base URL.
 */
const propertyEqualsFilter = (
  propertyEquals: HashEntityReadInput["propertyEquals"] = [],
): Filter[] =>
  propertyEquals.map(({ property, value }) => ({
    equal: [
      { path: ["properties", hashPropertyBaseUrl(property)] },
      { parameter: value },
    ],
  }));

/** Entities in any of these webs. */
const webIdsFilter = (webIds: readonly string[] = []): Filter[] =>
  anyOf(
    webIds.map((webId) => ({
      equal: [{ path: ["webId"] }, { parameter: webId }],
    })),
  );

/**
 * Entities archived neither by their metadata flag nor, as pages and
 * notifications are, by their `archived` property.
 */
const archivedBaseUrl = systemPropertyTypes.archived.propertyTypeBaseUrl;

const notArchivedFilters: Filter[] = [
  { equal: [{ path: ["archived"] }, { parameter: false }] },
  pageOrNotificationNotArchivedFilter,
];

/**
 * Whether an entity the graph returned is archived, by its metadata flag or,
 * as pages and notifications are, by its `archived` property: what
 * `notArchivedFilters` leaves out of matches, applied to the entities a
 * response holds, which the filter doesn't reach when they come by traversal.
 */
const isArchivedEntity = (
  entity: Pick<HashEntity, "metadata" | "properties">,
): boolean =>
  entity.metadata.archived === true ||
  entity.properties[archivedBaseUrl] === true;

/**
 * The editions of an entity an id matches: with drafts included, every
 * edition of the entity, its drafts too; otherwise the edition the id names
 * only (the live one, or the draft a draft id names).
 */
const entityEditionsFilter = (
  entityId: EntityId,
  includeDrafts: boolean,
): Filter =>
  includeDrafts
    ? generateEntityIdFilter({ entityId, includeArchived: true })
    : generateEntityEditionFilter(entityId);

/** What the reads need of the signed-in user. */
export type HashWebReadUser = Pick<
  User,
  "accountId" | "shortname" | "displayName"
> & {
  memberOf: readonly {
    org: Pick<User["memberOf"][number]["org"], "webId" | "shortname" | "name">;
  }[];
};

const noUserSignedIn: HashReadFailure = {
  error: "No user is signed in to HASH.",
};

/** The signed-in user's own web, then each org web they belong to. */
const websOf = (user: HashWebReadUser): HashWebReadResult["webs"] => [
  {
    // A user's web id is their account id.
    webId: user.accountId,
    kind: "user" as const,
    ...(user.shortname === undefined ? {} : { shortname: user.shortname }),
    ...(user.displayName === undefined ? {} : { name: user.displayName }),
  },
  ...user.memberOf.map(({ org }) => ({
    webId: org.webId,
    kind: "organization" as const,
    shortname: org.shortname,
    name: org.name,
  })),
];

/**
 * The webs a read covers: those its input names (`named`), else the
 * signed-in user's own web and each org web they belong to (`default`), so a
 * read that names no web never reaches into HASH's shared webs or other
 * users'. With no web named and no user signed in, there is nothing to cover.
 */
type HashReadWebScope = {
  readonly scope: HashWebScope;
  readonly webIds: readonly string[];
};

export const hashReadWebScope = (
  webIds: readonly string[] | undefined,
  user: HashWebReadUser | undefined,
): HashReadWebScope | HashReadFailure => {
  if (webIds !== undefined) {
    return { scope: "named", webIds: [...new Set(webIds)] };
  }
  return user === undefined
    ? noUserSignedIn
    : { scope: "default", webIds: websOf(user).map(({ webId }) => webId) };
};

/**
 * The webs an entity read is limited to. A read by `entityIds` alone is
 * limited to none: an entity id names its web, so a named entity is read
 * wherever it is. Otherwise the read's web scope (`hashReadWebScope`): the
 * webs named, else the user's own and org webs.
 */
export const hashEntityReadWebIds = (
  input: HashEntityReadInput,
  user: HashWebReadUser | undefined,
): { readonly webIds?: readonly string[] } | HashReadFailure => {
  if (input.entityIds !== undefined && input.webIds === undefined) {
    return {};
  }
  const webScope = hashReadWebScope(input.webIds, user);
  return "error" in webScope ? webScope : { webIds: webScope.webIds };
};

/**
 * The webs whose entities a read returns unmarked: the user's own and their
 * orgs'. Every other entity is external, and with no user signed in, all are.
 */
const ownWebIdsOf = (user: HashWebReadUser | undefined): ReadonlySet<WebId> =>
  new Set(
    (user === undefined ? [] : websOf(user)).map(({ webId }) => webId as WebId),
  );

/** One link from an entity, followed to the entity on its other end. */
const linkHops: readonly (readonly EntityTraversalEdge[])[] = [
  [
    { kind: "has-left-entity", direction: "incoming" },
    { kind: "has-right-entity", direction: "outgoing" },
  ],
  [
    { kind: "has-right-entity", direction: "incoming" },
    { kind: "has-left-entity", direction: "outgoing" },
  ],
];

/**
 * Every chain of `depth` links from the matched entities, each link followed
 * in either direction, and a matched link entity's own endpoints. A path
 * returns each entity along it, so the chains of `depth` links also reach
 * every shallower one. The graph takes at most 10 paths of at most 10 edges,
 * which bounds `depth` at `hashEntityReadMaxTraversalDepth`.
 */
const traversalPathsTo = (depth: number): EntityTraversalPath[] => {
  if (depth === 0) {
    return [];
  }
  let chains: EntityTraversalEdge[][] = [[]];
  for (let hop = 0; hop < depth; hop++) {
    chains = chains.flatMap((chain) =>
      linkHops.map((linkHop) => [...chain, ...linkHop]),
    );
  }
  return [
    ...chains.map((edges) => ({ edges })),
    { edges: [{ kind: "has-left-entity", direction: "outgoing" }] },
    { edges: [{ kind: "has-right-entity", direction: "outgoing" }] },
  ];
};

const namedDraftIds = (
  input: Pick<HashEntityReadInput, "entityIds">,
): Set<EntityId> =>
  new Set(
    (input.entityIds ?? [])
      .map((entityId) => entityId as EntityId)
      .filter((entityId) => extractDraftIdFromEntityId(entityId) !== undefined),
  );

/**
 * When named drafts alone enable drafts query-wide, scope drafts to those
 * named and links touching them. Otherwise leave the draft scope unchanged.
 */
const hashEntityReadOnlyDrafts = (
  input: HashEntityReadInput,
): ReadonlySet<EntityId> | undefined => {
  const named = namedDraftIds(input);
  return input.includeDrafts === true || named.size === 0 ? undefined : named;
};

/** Pagination state carried across entity-read pages, held in the page. */
export type HashEntityReadCursor = {
  readonly cursor: EntityQueryCursor;
  readonly temporalAxes?: QueryTemporalAxes;
};

const compareText = (left: string, right: string) =>
  left < right ? -1 : left > right ? 1 : 0;

/** `[key, value]` pairs ordered by key, by code unit. */
const byKey = <Value>(entries: [string, Value][]): [string, Value][] =>
  entries.sort(([left], [right]) => compareText(left, right));

/**
 * `value` written so that the same value restated gives the same JSON: lists
 * as sets (deduplicated, in one order), object keys in one order.
 */
const canonicalKeyValue = (value: unknown): unknown =>
  Array.isArray(value)
    ? [
        ...new Set(
          value.map((item) => JSON.stringify(canonicalKeyValue(item))),
        ),
      ].sort()
    : typeof value === "object" && value !== null
      ? Object.fromEntries(
          byKey(Object.entries(value)).map(([key, item]) => [
            key,
            canonicalKeyValue(item),
          ]),
        )
      : value;

/**
 * What decides what a read matches: every input field except `cursor` and
 * the read's `pageFields` (which only shape a page), each as the page
 * `resolved` it where given (such as the webs a read without webIds covers),
 * written canonically so that the same read restated (lists reordered or
 * repeated, a default spelled out) gives the same key. Every boolean a read
 * takes defaults to false, so a false one counts as omitted. A field added to
 * a read's input is part of its key unless named a page field.
 */
const hashReadKey = <Input extends object>(
  input: Input,
  pageFields: readonly string[],
  resolved: { readonly [Field in keyof Input]?: unknown } = {},
): string =>
  JSON.stringify(
    canonicalKeyValue(
      Object.fromEntries(
        Object.entries({ ...input, ...resolved }).filter(
          ([field, value]) =>
            field !== "cursor" &&
            !pageFields.includes(field) &&
            value !== undefined &&
            value !== false,
        ),
      ),
    ),
  );

/**
 * An entity read's key (`hashReadKey`), with each property condition named by
 * its base URL and the webs the read resolved to in place of the input's, so
 * it also changes when the signed-in user's webs do.
 */
const hashEntityReadKey = (
  input: HashEntityReadInput,
  webIds: readonly string[] | undefined,
): string =>
  hashReadKey(input, hashEntityReadPageFields, {
    propertyEquals: input.propertyEquals?.map(({ property, value }) => ({
      property: hashPropertyBaseUrl(property),
      value,
    })),
    webIds,
  });

/** An issued cursor: where the next page starts, and the key of the read that issued it. */
type HashReadCursorEntry<PageCursor> = {
  readonly pageCursor: PageCursor;
  readonly readKey: string;
};

/** How many issued cursors one read tool, entity or type, remembers. */
export const hashReadMaxCursors = 64;

/**
 * The page's memory of the cursors a read gave: each issued token is an
 * unguessable id standing for where the graph's next page starts (for an
 * entity read, also the snapshot time page 1 resolved) and the key of the
 * read that issued it (`hashReadKey`), so the model can neither edit a
 * timestamp to read older state, forge a cursor, nor carry one over to a
 * different read. Past `maxEntries`, the oldest token is forgotten.
 */
const createHashReadCursorStore = <PageCursor>({
  maxEntries = hashReadMaxCursors,
}: { readonly maxEntries?: number } = {}) => {
  const entries = new Map<string, HashReadCursorEntry<PageCursor>>();
  return {
    issue: (entry: HashReadCursorEntry<PageCursor>): string => {
      while (entries.size >= maxEntries) {
        const oldest = entries.keys().next().value;
        if (oldest === undefined) {
          break;
        }
        entries.delete(oldest);
      }
      const token = `c_${crypto.randomUUID()}`;
      entries.set(token, entry);
      return token;
    },
    resolve: (token: string): HashReadCursorEntry<PageCursor> | undefined =>
      entries.get(token),
    revoke: (token: string): void => {
      entries.delete(token);
    },
  };
};

const malformedCursor: HashReadFailure = {
  error:
    "The cursor is expired or wasn't issued by this read. Repeat the read without a cursor to start from the first page.",
};

/**
 * The refusal of a cursor carried to a read with a different key: which
 * fields may change between pages, and, for a read whose default scope is the
 * user's webs, that a change in them counts too.
 */
const cursorFromAnotherReadWith = ({
  pageFields,
  scopedToUserWebs,
}: {
  readonly pageFields: readonly string[];
  readonly scopedToUserWebs: boolean;
}): HashReadFailure => ({
  error: `The cursor belongs to a different read: its filters changed${scopedToUserWebs ? ", or, for a read without webIds or entityIds, the user's webs it covers did" : ""}. Only ${hashReadFieldList(pageFields, "and")} may change between pages. Repeat the read without a cursor to start from the first page.`,
});

const entityCursorFromAnotherRead = cursorFromAnotherReadWith({
  pageFields: hashEntityReadPageFields,
  scopedToUserWebs: true,
});

const typeCursorFromAnotherRead = cursorFromAnotherReadWith({
  pageFields: hashEntityTypeReadPageFields,
  scopedToUserWebs: false,
});

/**
 * The `queryEntitySubgraph` request for one page of a read, limited to
 * `webIds` (from `hashEntityReadWebIds`, never the input's own): every given
 * filter must match. An entity id that names a draft reads that draft,
 * whether or not drafts were asked for; unless they were, an id without a
 * draft part reads only the live entity, and of the drafts the graph returns
 * the read keeps only those named (`hashEntityReadOnlyDrafts`). The page
 * holds up to the input's `limit` of matches (default `hashEntityReadDefaultLimit`,
 * 100), starting at `pageCursor` (from the read's cursor store) at its
 * pinned `temporalAxes` when continuing a read, or else at the first match.
 */
export const hashEntityReadRequest = (
  input: Omit<HashEntityReadInput, "webIds" | "cursor">,
  webIds: readonly string[] | undefined,
  pageCursor?: HashEntityReadCursor,
): QueryEntitySubgraphRequest => {
  if (webIds?.length === 0) {
    // No web filter at all would read every web the user can see.
    throw new Error("An entity read's web scope can't be empty.");
  }
  const entityIds = (input.entityIds ?? []).map(
    (entityId) => entityId as EntityId,
  );
  const namesDraft = namedDraftIds(input).size > 0;
  return {
    filter: {
      all: [
        ...entityTypesFilter(input.entityTypes),
        ...propertyEqualsFilter(input.propertyEquals),
        ...anyOf(
          entityIds.map((entityId) =>
            entityEditionsFilter(entityId, input.includeDrafts === true),
          ),
        ),
        ...webIdsFilter(webIds),
        ...(input.includeArchived === true ? [] : notArchivedFilters),
      ],
    },
    temporalAxes: pageCursor?.temporalAxes ?? currentTimeInstantTemporalAxes,
    traversalPaths: traversalPathsTo(
      input.traversalDepth ?? hashEntityReadDefaultTraversalDepth,
    ),
    includeDrafts: input.includeDrafts === true || namesDraft,
    includePermissions: false,
    // The entities' types, closed and resolved, for the titles and
    // descriptions of their types and properties.
    includeEntityTypes: "resolved",
    limit: input.limit ?? hashEntityReadDefaultLimit,
    ...(pageCursor === undefined ? {} : { cursor: pageCursor.cursor }),
  };
};

/** The closed type of an entity with these types, if the response has it. */
const closedTypeIn = (
  closedMultiEntityTypes: ClosedMultiEntityTypesRootMap | undefined,
  entityTypeIds: [VersionedUrl, ...VersionedUrl[]],
): ClosedMultiEntityType | undefined => {
  try {
    return getClosedMultiEntityTypeFromMap(
      closedMultiEntityTypes,
      entityTypeIds,
    );
  } catch {
    return undefined;
  }
};

/** Collect actual keys, including nested objects and arrays; definitions remain authoritative. */
const collectPropertyKeys = (value: unknown, found: Set<string>) => {
  if (Array.isArray(value)) {
    for (const item of value) {
      collectPropertyKeys(item, found);
    }
  } else if (typeof value === "object" && value !== null) {
    for (const [key, item] of Object.entries(value)) {
      found.add(key);
      collectPropertyKeys(item, found);
    }
  }
};

/**
 * `value` with every object's keys in one order, at every depth, and arrays in
 * their own order: the same keys always come out in the same order, whatever
 * order they arrive in. The graph holds an entity's properties, each
 * nested property object, and each object a data-type value holds (such as a
 * Petri net's definition) in Rust hash maps (`PropertyObject`,
 * `PropertyValue::Object`), so it serialises their keys in a different order
 * on every call: their order carries nothing, and sorting them makes identical
 * reads identical. Built via `Object.fromEntries` (`CreateDataPropertyOrThrow`)
 * so a `"__proto__"` key never mutates a prototype.
 */
const withSortedKeys = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(withSortedKeys)
    : typeof value === "object" && value !== null
      ? Object.fromEntries(
          byKey(Object.entries(value)).map(([key, item]) => [
            key,
            withSortedKeys(item),
          ]),
        )
      : value;

/**
 * `entity`'s label, from its properties in `withSortedKeys` order. Labelled
 * raw, it would depend on the order the graph delivered them: without a label
 * property, `generateEntityLabel` keeps the last of the properties that share a
 * slug, and it stringifies an object-valued label property in its key order.
 */
const labelOf = (
  closedType: ClosedMultiEntityType,
  entity: Pick<HashEntity, "metadata" | "properties">,
) =>
  generateEntityLabel(closedType, {
    metadata: entity.metadata,
    properties: withSortedKeys(entity.properties) as HashEntity["properties"],
  });

/** Whether `fullValuesFor` names this edition: by its own id, or by the id of its entity without a draft part. */
const namesEdition = (named: string, entityId: string) =>
  named === entityId || named === hashBaseEntityId(entityId);

/**
 * When `properties` is set, keeps only chosen property base URLs plus any
 * property targeted by `fullValuesFor` (a whole-entity id keeps every property
 * on that entity, or, without a draft part, on every edition of it;
 * `{ entityId, path }` keeps the top-level property matching
 * `path[0]` by exact key, base URL, or shared slug).
 */
const projectEntityProperties = (
  entityId: string,
  properties: Record<string, unknown>,
  selectedBaseUrls: ReadonlySet<string> | undefined,
  fullValuesFor: HashEntityReadInput["fullValuesFor"] = [],
): Record<string, unknown> => {
  if (selectedBaseUrls === undefined) {
    return properties;
  }
  if (
    fullValuesFor.some(
      (entry) => typeof entry === "string" && namesEdition(entry, entityId),
    )
  ) {
    return properties;
  }
  const pathFirstSteps = fullValuesFor.flatMap((entry) =>
    typeof entry === "object" &&
    namesEdition(entry.entityId, entityId) &&
    entry.path[0] !== undefined
      ? [entry.path[0]]
      : [],
  );
  // Build via `Object.fromEntries` (`CreateDataPropertyOrThrow`) so an own
  // `"__proto__"` property key never mutates the projected object's prototype.
  return Object.fromEntries(
    Object.entries(properties).filter(
      ([key]) =>
        selectedBaseUrls.has(key) ||
        pathFirstSteps.some(
          (step) =>
            key === step ||
            key === hashPropertyBaseUrl(step) ||
            hashPropertySlug(key) === step,
        ),
    ),
  );
};

type EditionRecord = {
  readonly metadata: {
    readonly recordId: {
      readonly entityId: string;
      readonly editionId: string;
    };
  };
};

/**
 * Each matched edition's position in the graph's page order: `getRoots`
 * follows `subgraph.roots`, the list the cursor continues.
 */
const rootOrderOf = (
  subgraph: ReturnType<
    typeof deserializeQueryEntitySubgraphResponse
  >["subgraph"],
): ReadonlyMap<string, number> =>
  new Map(
    getRoots(subgraph).map(({ metadata }, index) => [
      metadata.recordId.editionId,
      index,
    ]),
  );

/**
 * `editions` in an order that depends only on which editions they are, not on
 * the order the graph serialised its vertices (a hash map, so a different
 * order on every call): matched editions first, in `rootOrder`, then every
 * other edition by entity id and edition id. Fixing the order here keeps the
 * payload guard, the refusal's counts and Brunch's text in step: a read past
 * Brunch's render stop estimates its tokens from the entities rendered first,
 * so the order alone could move a read between refused and shown.
 */
const inPageOrder = <Edition extends EditionRecord>(
  editions: readonly Edition[],
  rootOrder: ReadonlyMap<string, number>,
): Edition[] =>
  [...editions].sort((left, right) => {
    const leftRoot = rootOrder.get(left.metadata.recordId.editionId);
    const rightRoot = rootOrder.get(right.metadata.recordId.editionId);
    if (leftRoot !== undefined && rightRoot !== undefined) {
      return leftRoot - rightRoot;
    }
    if (leftRoot !== undefined || rightRoot !== undefined) {
      return leftRoot === undefined ? 1 : -1;
    }
    return (
      compareText(
        left.metadata.recordId.entityId,
        right.metadata.recordId.entityId,
      ) ||
      compareText(
        left.metadata.recordId.editionId,
        right.metadata.recordId.editionId,
      )
    );
  });

/**
 * Every entity edition in the response, each described only from itself, so
 * its edition id is the edition whose properties it carries, and labelled
 * where its closed type was resolved; and the title and description of each
 * candidate property definition matched by a returned key, and the title of
 * each type. Unless `includeArchived` is true, entities archived by either
 * `metadata.archived` or their `archived` property are left out (the request's
 * filter applies only to matched roots, not traversed entities). Given
 * `onlyDrafts`, retain named drafts and draft links touching them without
 * expanding that set. Entities outside `ownWebIds` are marked `external`, and
 * so is a link's endpoint that wasn't returned when its id names such a web.
 * Matched entities come first, in the graph's page order, then those reached
 * by links (`inPageOrder`), and each entity's types and the keys of its
 * properties at every depth are sorted (`withSortedKeys`), so identical reads
 * give identical results.
 * When more follow, the result's `cursor` is the token `issueCursor` gives
 * for the graph's cursor and the snapshot time this page resolved.
 */
const hashEntityReadResult = (
  response: QueryEntitySubgraphQuery,
  ownWebIds: ReadonlySet<WebId>,
  {
    issueCursor,
    onlyDrafts,
    includeArchived = false,
    properties: chosenProperties,
    fullValuesFor,
  }: {
    issueCursor: (pageCursor: HashEntityReadCursor) => string;
    onlyDrafts?: ReadonlySet<EntityId>;
    includeArchived?: boolean;
    properties?: HashEntityReadInput["properties"];
    fullValuesFor?: HashEntityReadInput["fullValuesFor"];
  },
): HashEntityReadResult => {
  const { subgraph, closedMultiEntityTypes, definitions, cursor } =
    deserializeQueryEntitySubgraphResponse(response.queryEntitySubgraph);
  const matched = rootOrderOf(subgraph);
  const selectedBaseUrls =
    chosenProperties === undefined
      ? undefined
      : new Set(chosenProperties.map(hashPropertyBaseUrl));

  const onlyDraftBaseIds =
    onlyDrafts === undefined
      ? undefined
      : new Set([...onlyDrafts].map(hashBaseEntityId));

  const entities = inPageOrder(getEntities(subgraph, false), matched)
    .filter((entity) => includeArchived || !isArchivedEntity(entity))
    .filter(({ metadata: { recordId }, linkData }) => {
      const { entityId } = recordId;
      return (
        onlyDrafts === undefined ||
        extractDraftIdFromEntityId(entityId) === undefined ||
        onlyDrafts.has(entityId) ||
        (linkData !== undefined &&
          onlyDraftBaseIds !== undefined &&
          (onlyDraftBaseIds.has(hashBaseEntityId(linkData.leftEntityId)) ||
            onlyDraftBaseIds.has(hashBaseEntityId(linkData.rightEntityId))))
      );
    })
    .map((entity) => {
      const closedType = closedTypeIn(
        closedMultiEntityTypes,
        entity.metadata.entityTypeIds,
      );
      // Label derives from the full entity before browser-side property projection.
      const label =
        closedType === undefined ? undefined : labelOf(closedType, entity);
      const projectedProperties = projectEntityProperties(
        entity.metadata.recordId.entityId,
        entity.properties,
        selectedBaseUrls,
        fullValuesFor,
      );
      return { entity, closedType, label, properties: projectedProperties };
    });

  // Key matches select candidate definitions, not ownership or applicability.
  // Preserve every returned version rather than choosing one global definition.
  // The graph keys definitions by a hash map, so sort them by id.
  const usedBaseUrls = new Set<string>();
  for (const { properties } of entities) {
    collectPropertyKeys(properties, usedBaseUrls);
  }
  const propertyTypes = Object.values(definitions?.propertyTypes ?? {})
    .flatMap(({ $id, title, description }) => {
      const baseUrl = extractBaseUrl($id);
      return usedBaseUrls.has(baseUrl)
        ? [
            {
              baseUrl,
              propertyTypeId: $id,
              title,
              description,
            },
          ]
        : [];
    })
    .sort(
      (left, right) =>
        compareText(left.baseUrl, right.baseUrl) ||
        compareText(left.propertyTypeId, right.propertyTypeId),
    );
  const typeTitles = new Map(
    entities.flatMap(({ closedType }) =>
      (closedType?.allOf ?? []).map(({ $id, title }) => [$id, title] as const),
    ),
  );
  // An entity's types are a hash set in the graph, so sort them by id.
  const typeIdsOf = ({ metadata }: (typeof entities)[number]["entity"]) =>
    [...metadata.entityTypeIds].sort(compareText);
  const usedTypeIds = new Set(
    entities.flatMap(({ entity }) => typeIdsOf(entity)),
  );
  const returnedBaseIds = new Set(
    entities.map(({ entity }) =>
      hashBaseEntityId(entity.metadata.recordId.entityId),
    ),
  );
  // A link endpoint that wasn't returned is marked external by the web its id
  // names, as a returned entity is.
  const isUnreadExternal = (entityId: EntityId) =>
    !returnedBaseIds.has(hashBaseEntityId(entityId)) &&
    !ownWebIds.has(extractWebIdFromEntityId(entityId));
  const resolvedTemporalAxes = subgraph.temporalAxes.resolved;

  return {
    propertyTypes,
    entityTypes: [...usedTypeIds].flatMap((entityTypeId) => {
      const title = typeTitles.get(entityTypeId);
      return title === undefined ? [] : [{ entityTypeId, title }];
    }),
    entities: entities.map(({ entity, label, properties }) => {
      const { entityId, editionId } = entity.metadata.recordId;
      const { linkData } = entity;
      const webId = extractWebIdFromEntityId(entityId);
      return {
        entityId,
        editionId,
        webId,
        ...(ownWebIds.has(webId) ? {} : { external: true as const }),
        entityTypeIds: typeIdsOf(entity),
        ...(label === undefined ? {} : { label }),
        properties: Object.fromEntries(
          byKey(Object.entries(properties)).map(([key, value]) => [
            key,
            withSortedKeys(value),
          ]),
        ),
        draft: extractDraftIdFromEntityId(entityId) !== undefined,
        matched: matched.has(editionId),
        ...(linkData === undefined
          ? {}
          : {
              linkData: {
                leftEntityId: linkData.leftEntityId,
                rightEntityId: linkData.rightEntityId,
                ...(isUnreadExternal(linkData.leftEntityId)
                  ? { leftEntityExternal: true as const }
                  : {}),
                ...(isUnreadExternal(linkData.rightEntityId)
                  ? { rightEntityExternal: true as const }
                  : {}),
              },
            }),
      };
    }),
    ...(cursor === undefined || cursor === null
      ? {}
      : {
          cursor: issueCursor({ cursor, temporalAxes: resolvedTemporalAxes }),
        }),
  };
};

/** Runs one `queryEntitySubgraph` request as the signed-in user. */
export type QueryEntitySubgraph = (
  request: QueryEntitySubgraphRequest,
  signal: AbortSignal,
) => Promise<QueryEntitySubgraphQuery>;

const utf8ByteLength = (text: string) => new TextEncoder().encode(text).length;

/**
 * Lower bound on the UTF-8 byte count of `value`'s JSON, stopping as soon as
 * it passes `limit` so large or repeated strings (such as shared property
 * descriptions across 1,000 entity types) don't allocate a huge JSON string
 * before being refused. A result over `limit` proves the JSON is too; one at
 * or under it proves nothing, so the caller serializes to decide.
 *
 * Its domain is the JSON-shaped results these tools build: plain objects and
 * arrays of strings, numbers, booleans, `null`, and object fields that are
 * `undefined` (which JSON leaves out, so they count nothing). Strings and keys
 * count their unescaped UTF-8 bytes, which escaping only adds to, and
 * numbers, booleans, `null` and brackets count exactly what JSON writes.
 */
const jsonBytesAtMost = (value: unknown, limit: number): number => {
  let bytes = 0;
  const pending: unknown[] = [value];
  while (pending.length > 0 && bytes <= limit) {
    const here = pending.pop();
    if (typeof here === "string") {
      // Every UTF-16 code unit encodes to at least 1 UTF-8 byte, so check
      // string length in O(1) before encoding.
      if (bytes + here.length + 2 > limit) {
        return bytes + here.length + 2;
      }
      bytes += utf8ByteLength(here) + 2;
    } else if (Array.isArray(here)) {
      // `[a,b]`: brackets and a comma between items; `[]` is 2.
      bytes += Math.max(here.length + 1, 2);
      if (bytes > limit) {
        break;
      }
      for (const item of here) {
        pending.push(item);
      }
    } else if (typeof here === "object" && here !== null) {
      const entries = Object.entries(here as Record<string, unknown>).filter(
        ([, item]) => item !== undefined,
      );
      // `{"k":v,"l":w}`: braces, a key's quotes and colon, and a comma
      // between entries; `{}` is 2.
      bytes += Math.max(entries.length * 4 + 1, 2);
      for (const [key, item] of entries) {
        if (bytes + key.length > limit) {
          return bytes + key.length;
        }
        bytes += utf8ByteLength(key);
        pending.push(item);
      }
    } else if (typeof here === "number") {
      // JSON writes a finite number as `String` does, and any other as `null`.
      bytes += Number.isFinite(here) ? String(here).length : 4;
    } else if (typeof here === "boolean") {
      bytes += here ? 4 : 5;
    } else if (here === null || here === undefined) {
      // An array writes `undefined` as `null`.
      bytes += 4;
    }
  }
  return bytes;
};

const serializedPayloadBytes = (
  value: unknown,
  limit = hashEntityReadMaxPayloadBytes,
) => {
  const lowerBound = jsonBytesAtMost(value, limit);
  if (lowerBound > limit) {
    return lowerBound;
  }
  return utf8ByteLength(JSON.stringify(value));
};

/**
 * A read whose query failed settles with the failure's message, so the agent
 * can tell the model why. A cancelled call still rejects: nobody awaits it.
 */
const settlingQueryFailure = async <Result>(
  signal: AbortSignal,
  read: () => Promise<Result>,
): Promise<Result | HashReadFailure> => {
  try {
    return await read();
  } catch (error) {
    if (signal.aborted) {
      throw error;
    }
    return {
      error: error instanceof Error ? error.message : "The HASH query failed.",
    };
  }
};

/**
 * Brunch's HASH entity read, run in the page, over the webs in scope for the
 * user signed in when it runs, marking entities outside their webs external.
 * One call reads one page, from the input's cursor if it has one: a token
 * this tool issued and still remembers (the last `hashReadMaxCursors`),
 * standing for the graph's cursor and page 1's snapshot time, both of which
 * stay in the page. An input the agent's contract doesn't allow rejects; a
 * failed query, a cursor this tool didn't give (or has forgotten), a cursor
 * given by a read that matched differently (`hashReadKey`), or a read
 * that names neither webs nor entities with no user to scope to, settles
 * `{ error }`. A serialized result over `hashEntityReadMaxPayloadBytes`, the
 * browser-to-agent transport limit, settles `{ refused: true, ... }`.
 */
export const createHashEntityReadTool = (
  queryEntitySubgraph: QueryEntitySubgraph,
  currentUser: () => HashWebReadUser | undefined,
): PetrinautAiAutomaticTool => {
  const cursors = createHashReadCursorStore<HashEntityReadCursor>();
  return {
    toolName: brunchTools.hashQueryEntities,
    inputParser: { parse: parseHashEntityReadInput },
    outputParser: { parse: (value) => value },
    execute: async ({ input, signal }) => {
      const readInput = parseHashEntityReadInput(input);
      const cursorEntry =
        readInput.cursor === undefined
          ? undefined
          : cursors.resolve(readInput.cursor);
      if (readInput.cursor !== undefined && cursorEntry === undefined) {
        return malformedCursor;
      }
      const user = currentUser();
      const webScope = hashEntityReadWebIds(readInput, user);
      if ("error" in webScope) {
        return webScope;
      }
      const readKey = hashEntityReadKey(readInput, webScope.webIds);
      if (cursorEntry !== undefined && cursorEntry.readKey !== readKey) {
        return entityCursorFromAnotherRead;
      }
      const pageCursor = cursorEntry?.pageCursor;
      const request = hashEntityReadRequest(
        readInput,
        webScope.webIds,
        pageCursor,
      );
      return settlingQueryFailure(
        signal,
        async (): Promise<HashEntityReadResult | HashEntityReadOversized> => {
          const result = hashEntityReadResult(
            await queryEntitySubgraph(request, signal),
            ownWebIdsOf(user),
            {
              issueCursor: (issued) =>
                cursors.issue({ pageCursor: issued, readKey }),
              onlyDrafts: hashEntityReadOnlyDrafts(readInput),
              includeArchived: readInput.includeArchived === true,
              properties: readInput.properties,
              fullValuesFor: readInput.fullValuesFor,
            },
          );
          const payloadBytes = serializedPayloadBytes(result);
          if (payloadBytes > hashEntityReadMaxPayloadBytes) {
            if (result.cursor !== undefined) {
              cursors.revoke(result.cursor);
            }
            const matched = result.entities.filter(
              (entity) => entity.matched,
            ).length;
            return {
              refused: true as const,
              payloadBytes,
              matched,
              linked: result.entities.length - matched,
            };
          }
          return result;
        },
      );
    },
  };
};

type QueryEntityTypesRequest = QueryEntityTypesQueryVariables["request"];

const latestTypeVersionFilter: Filter = {
  equal: [{ path: ["version"] }, { parameter: "latest" }],
};

/**
 * The `queryEntityTypes` request for one page: every given filter must match.
 * A latest-only read (`hashEntityTypeReadLatestOnly`) applies a single
 * `version == "latest"` filter to its base URLs, `titles`, `webIds`, or
 * unfiltered query (grouped so Postgres emits the `ontology_ids` CTE at most
 * once), and matches any versioned `entityTypeIds` at their own version. Any
 * other read adds no latest filter, so cursor pagination (`after`) works.
 */
export const hashEntityTypeReadRequest = (
  input: Omit<HashEntityTypeReadInput, "cursor">,
  after?: VersionedUrl,
): QueryEntityTypesRequest => {
  const entityTypeIds = input.entityTypeIds;
  let idFilters: Filter[];

  if (!hashEntityTypeReadLatestOnly(input)) {
    idFilters = anyOf(
      (entityTypeIds ?? []).map((id) => ({
        equal: [{ path: [hashEntityTypeSelectorKind(id)] }, { parameter: id }],
      })),
    );
  } else if (entityTypeIds === undefined) {
    idFilters = [latestTypeVersionFilter];
  } else {
    const baseUrls = entityTypeIds.filter(
      (id) => hashEntityTypeSelectorKind(id) === "baseUrl",
    );
    const versionedUrls = entityTypeIds.filter(
      (id) => hashEntityTypeSelectorKind(id) === "versionedUrl",
    );
    if (versionedUrls.length === 0) {
      idFilters = [
        latestTypeVersionFilter,
        ...anyOf(
          baseUrls.map((id) => ({
            equal: [{ path: ["baseUrl"] }, { parameter: id }],
          })),
        ),
      ];
    } else {
      // Group all base URLs under a single `version == "latest"` branch so
      // Postgres emits the `ontology_ids` CTE once, never duplicated.
      idFilters = anyOf([
        {
          all: [
            latestTypeVersionFilter,
            ...anyOf(
              baseUrls.map((id) => ({
                equal: [{ path: ["baseUrl"] }, { parameter: id }],
              })),
            ),
          ],
        },
        ...versionedUrls.map((id) => ({
          equal: [{ path: ["versionedUrl"] }, { parameter: id }],
        })),
      ]);
    }
  }

  return {
    filter: {
      all: [
        ...idFilters,
        ...anyOf(
          (input.titles ?? []).map((title) => ({
            equal: [{ path: ["title"] }, { parameter: title }],
          })),
        ),
        ...anyOf(
          (input.webIds ?? []).map((webId) => ({
            equal: [{ path: ["webId"] }, { parameter: webId }],
          })),
        ),
      ],
    },
    // `QueryEntityTypesResponse` exposes no server-resolved `temporalAxes`, so
    // paginated type reads (those not latest-only) resolve
    // live `now` per page rather than pinning a potentially skewed browser clock.
    temporalAxes: currentTimeInstantTemporalAxes,
    includeEntityTypes: "resolved",
    limit: input.limit ?? hashEntityTypeReadDefaultLimit,
    ...(after === undefined ? {} : { after }),
  };
};

/**
 * Each returned type with its properties (keyed by base URL and listed by it, carrying title
 * and description/units where resolved), its links, and, when more follow,
 * either `cursor`, the token `issueCursor` gives for the graph's cursor, or,
 * for a latest-only read, which can't page (H-1442), `hasMore: true`. A type is marked
 * `external` unless its metadata places it in one of `ownWebIds`: a type in
 * any other web (HASH's shared webs included) or fetched from outside HASH is.
 */
const hashEntityTypeReadResult = (
  response: QueryEntityTypesQuery,
  ownWebIds: ReadonlySet<WebId>,
  {
    latestOnly,
    issueCursor,
    maxPayloadBytes = hashEntityReadMaxPayloadBytes,
  }: {
    readonly latestOnly: boolean;
    readonly issueCursor: (after: VersionedUrl) => string;
    readonly maxPayloadBytes?: number;
  },
): HashEntityTypeReadResult | HashEntityTypeReadOversized => {
  const { entityTypes, closedEntityTypes, definitions, cursor } =
    response.queryEntityTypes;
  const closedById = new Map(
    (closedEntityTypes ?? []).map((closed) => [closed.$id, closed]),
  );
  // Count a lower bound on the result's UTF-8 bytes as it is built, so shared
  // descriptions repeated across up to 1,000 types stop at `maxPayloadBytes`
  // instead of materializing and serializing hundreds of megabytes first. Each
  // piece counts at most what it adds to the JSON, so a refusal here means the
  // result is over the limit; one that fits is still measured whole.
  // `{"entityTypes":[]}`: a cursor or `hasMore` only adds to it.
  let estimatedBytes = jsonBytesAtMost({ entityTypes: [] }, maxPayloadBytes);
  /** Adds `piece`'s bytes, and a comma unless it is its list's first item. */
  const overLimitWith = (piece: unknown, first: boolean) => {
    estimatedBytes +=
      (first ? 0 : 1) +
      jsonBytesAtMost(piece, maxPayloadBytes - estimatedBytes);
    return estimatedBytes > maxPayloadBytes;
  };
  const refusal = () => ({
    refused: true as const,
    payloadBytes: estimatedBytes,
    types: entityTypes.length,
  });
  const projected: HashEntityTypeReadResult["entityTypes"] = [];
  for (const { schema, metadata } of entityTypes) {
    const closed = closedById.get(schema.$id);
    const properties = closed?.properties ?? schema.properties;
    const links = closed?.links ?? schema.links ?? {};
    const own =
      isOwnedOntologyElementMetadata(metadata) &&
      ownWebIds.has(metadata.webId as WebId);
    const projectedType: HashEntityTypeReadResult["entityTypes"][number] = {
      entityTypeId: schema.$id,
      title: schema.title,
      description: schema.description,
      ...(own ? {} : { external: true as const }),
      properties: [],
      links: [],
    };
    if (overLimitWith(projectedType, projected.length === 0)) {
      return refusal();
    }
    // A type's properties and links are hash maps in the graph, so they are
    // listed by key; each link's destinations keep their schema's order.
    for (const [baseUrl, value] of byKey(Object.entries(properties))) {
      const ref = "items" in value ? value.items.$ref : value.$ref;
      const propertyDef = definitions?.propertyTypes[ref];
      const projectedProperty = {
        baseUrl,
        ...(propertyDef?.title === undefined
          ? {}
          : { title: propertyDef.title }),
        ...(propertyDef?.description === undefined
          ? {}
          : { description: propertyDef.description }),
      };
      if (
        overLimitWith(projectedProperty, projectedType.properties.length === 0)
      ) {
        return refusal();
      }
      projectedType.properties.push(projectedProperty);
    }
    for (const [linkEntityTypeId, value] of byKey(Object.entries(links))) {
      const title =
        definitions?.entityTypes[linkEntityTypeId as VersionedUrl]?.title;
      const destinations =
        "oneOf" in value.items
          ? value.items.oneOf.map(({ $ref }) => $ref)
          : undefined;
      const projectedLink = {
        linkEntityTypeId,
        ...(title === undefined ? {} : { title }),
        ...(destinations === undefined
          ? {}
          : { destinationEntityTypeIds: destinations }),
      };
      if (overLimitWith(projectedLink, projectedType.links.length === 0)) {
        return refusal();
      }
      projectedType.links.push(projectedLink);
    }
    projected.push(projectedType);
  }
  return {
    entityTypes: projected,
    ...(cursor === undefined
      ? {}
      : latestOnly
        ? { hasMore: true as const }
        : { cursor: issueCursor(cursor) }),
  };
};

/** Runs one `queryEntityTypes` request as the signed-in user. */
export type QueryEntityTypes = (
  request: QueryEntityTypesRequest,
  signal: AbortSignal,
) => Promise<QueryEntityTypesQuery>;

/**
 * Brunch's HASH entity type read, run in the page, unscoped (most types live
 * in HASH's shared webs) but marking types outside the webs of the user
 * signed in when it runs external. One call reads one page, from the input's
 * cursor if it has one: a token this tool issued and still remembers (the
 * last `hashReadMaxCursors`), standing for the graph's cursor, which
 * stays in the page. An input the agent's contract doesn't allow rejects; a
 * failed query, a cursor this tool didn't give (or has forgotten), or one
 * given by a read that matched differently (`hashReadKey`) settles
 * `{ error }`. A serialized result over `hashEntityReadMaxPayloadBytes`
 * settles `{ refused: true, ... }`.
 */
export const createHashEntityTypeReadTool = (
  queryEntityTypes: QueryEntityTypes,
  currentUser: () => HashWebReadUser | undefined,
): PetrinautAiAutomaticTool => {
  const cursors = createHashReadCursorStore<VersionedUrl>();
  return {
    toolName: brunchTools.hashQueryEntityTypes,
    inputParser: { parse: parseHashEntityTypeReadInput },
    outputParser: { parse: (value) => value },
    execute: async ({ input, signal }) => {
      const typeInput = parseHashEntityTypeReadInput(input);
      const cursorEntry =
        typeInput.cursor === undefined
          ? undefined
          : cursors.resolve(typeInput.cursor);
      if (typeInput.cursor !== undefined && cursorEntry === undefined) {
        return malformedCursor;
      }
      // Keyed only when a cursor is checked or issued, so a read that gives
      // none serializes nothing.
      const readKey = () =>
        hashReadKey(typeInput, hashEntityTypeReadPageFields);
      if (cursorEntry !== undefined && cursorEntry.readKey !== readKey()) {
        return typeCursorFromAnotherRead;
      }
      const request = hashEntityTypeReadRequest(
        typeInput,
        cursorEntry?.pageCursor,
      );
      return settlingQueryFailure(
        signal,
        async (): Promise<
          HashEntityTypeReadResult | HashEntityTypeReadOversized
        > => {
          const result = hashEntityTypeReadResult(
            await queryEntityTypes(request, signal),
            ownWebIdsOf(currentUser()),
            {
              latestOnly: hashEntityTypeReadLatestOnly(typeInput),
              issueCursor: (after) =>
                cursors.issue({ pageCursor: after, readKey: readKey() }),
            },
          );
          if ("refused" in result) {
            return result;
          }
          const payloadBytes = serializedPayloadBytes(result);
          if (payloadBytes > hashEntityReadMaxPayloadBytes) {
            if (result.cursor !== undefined) {
              cursors.revoke(result.cursor);
            }
            return {
              refused: true as const,
              payloadBytes,
              types: result.entityTypes.length,
            };
          }
          return result;
        },
      );
    },
  };
};

/** The signed-in user's own web, then each org web they belong to. */
const hashWebReadResult = (
  user: HashWebReadUser | undefined,
): HashWebReadResult | HashReadFailure =>
  user === undefined ? noUserSignedIn : { webs: websOf(user) };

type SummarizeEntitiesRequest = SummarizeEntitiesQueryVariables["request"];

const endpointAnchorFilter = (
  anchor: HashJoinEndpointAnchor | undefined,
): Filter[] =>
  anchor === undefined
    ? []
    : anyOf(
        anchor.entityTypes.map((type) => ({
          equal: [
            {
              path: [anchor.endpoint, "type", hashEntityTypeSelectorKind(type)],
            },
            { parameter: type },
          ],
        })),
      );

const entityCountFilter = (
  selector: HashJoinTypeSelector,
  webIds: readonly string[],
  includeArchived: boolean,
): Filter => ({
  all: [
    ...entityTypesFilter(selector.entityTypes),
    ...propertyEqualsFilter(selector.propertyEquals),
    ...endpointAnchorFilter(selector.endpointAnchor),
    ...webIdsFilter(webIds),
    ...(includeArchived ? [] : notArchivedFilters),
  ],
});

/**
 * The `summarizeEntities` request for one count: the entity read's filters
 * for types, property values and (unless `includeArchived`) not being
 * archived, limited to the webs in scope, with the total, the count per direct
 * type and its title, and the count per web.
 */
export const hashEntityCountRequest = (
  input: Omit<HashEntityCountInput, "webIds">,
  webIds: readonly string[],
): SummarizeEntitiesRequest => {
  if (webIds.length === 0) {
    throw new Error("An entity count's web scope can't be empty.");
  }
  return {
    filter: entityCountFilter(
      {
        entityTypes: input.entityTypes,
        propertyEquals: input.propertyEquals,
      },
      webIds,
      input.includeArchived === true,
    ),
    temporalAxes: currentTimeInstantTemporalAxes,
    includeDrafts: input.includeDrafts === true,
    includeCount: true,
    includeTypeIds: true,
    includeTypeTitles: true,
    includeWebIds: true,
  };
};

/**
 * The count, each direct type counted, most first, with its title, and every
 * web in scope with its count, named where it is the user's own or one of
 * their orgs'. A response without a count fails the count.
 */
const hashEntityCountResult = (
  response: SummarizeEntitiesQuery,
  { scope, webIds }: HashReadWebScope,
  user: HashWebReadUser | undefined,
): HashEntityCountResult => {
  const {
    count,
    typeIds = {},
    typeTitles = {},
    webIds: webCounts = {},
  } = response.summarizeEntities;
  if (count === undefined) {
    throw new Error("HASH's graph returned a summary without a count.");
  }
  const known = new Map(
    (user === undefined ? [] : websOf(user)).map((web) => [web.webId, web]),
  );
  return {
    count,
    webScope: scope,
    entityTypes: Object.entries(typeIds)
      .map(([entityTypeId, typeCount]) => {
        const title = typeTitles[entityTypeId as VersionedUrl];
        return {
          entityTypeId,
          ...(title === undefined ? {} : { title }),
          count: typeCount,
        };
      })
      .sort(
        (left, right) =>
          right.count - left.count ||
          left.entityTypeId.localeCompare(right.entityTypeId),
      ),
    webs: webIds.map((webId) => ({
      ...known.get(webId),
      webId,
      count: Object.hasOwn(webCounts, webId)
        ? (webCounts[webId as keyof typeof webCounts] ?? 0)
        : 0,
    })),
  };
};

/** Runs one `summarizeEntities` request as the signed-in user. */
export type SummarizeEntities = (
  request: SummarizeEntitiesRequest,
  signal: AbortSignal,
) => Promise<SummarizeEntitiesQuery>;

/**
 * The graph as a count by links reaches it (`runHashEntityJoinCount`):
 * resolves one server-clock `QueryTemporalAxes` snapshot via a `limit: 0`
 * subgraph probe and reuses that exact pinned snapshot across every
 * `summarizeEntities` (`size`) and `queryEntitySubgraph` (`page`) call of the
 * join, so concurrent edits between requests cannot fabricate phantom paths
 * or drift `size` against `page`. Non-id reads stay in `webScope` and omit
 * entity-type resolution and labelling; post-join id reads span any web,
 * resolve types to compute clipped labels for displayed entities only, and
 * mark entities outside the user's webs `external`.
 */
const hashJoinGraph = (
  summarizeEntities: SummarizeEntities,
  queryEntitySubgraph: QueryEntitySubgraph,
  webScope: HashReadWebScope,
  user: HashWebReadUser | undefined,
  {
    includeDrafts,
    includeArchived,
  }: { readonly includeDrafts: boolean; readonly includeArchived: boolean },
): HashJoinGraph<EntityQueryCursor> => {
  const ownWebIds = ownWebIdsOf(user);
  let snapshotPromise: Promise<QueryTemporalAxes> | undefined;
  const resolveSnapshot = (signal: AbortSignal): Promise<QueryTemporalAxes> => {
    snapshotPromise ??= queryEntitySubgraph(
      {
        filter: { all: [] },
        temporalAxes: currentTimeInstantTemporalAxes,
        traversalPaths: [],
        includeDrafts: false,
        includePermissions: false,
        limit: 0,
      },
      signal,
    ).then(
      (response) =>
        deserializeQueryEntitySubgraphResponse(response.queryEntitySubgraph)
          .subgraph.temporalAxes.resolved,
    );
    return snapshotPromise;
  };
  return {
    size: async (selector, signal) => {
      const temporalAxes = await resolveSnapshot(signal);
      const response = await summarizeEntities(
        {
          filter: entityCountFilter(selector, webScope.webIds, includeArchived),
          temporalAxes,
          includeDrafts,
          includeCount: true,
        },
        signal,
      );
      const { count } = response.summarizeEntities;
      if (count === undefined) {
        throw new Error("HASH's graph returned a summary without a count.");
      }
      return count;
    },
    page: async (selector, limit, cursor, signal) => {
      const temporalAxes = await resolveSnapshot(signal);
      const isLabelLookup = "entityIds" in selector;
      // Label lookups use base entity IDs, matched as the entity read matches
      // them (`entityEditionsFilter`), so with drafts, draft-only and
      // draft-edited displayed entities return their draft edition for
      // labelling; otherwise the live edition only.
      const filter: Filter = isLabelLookup
        ? {
            all: [
              ...anyOf(
                selector.entityIds.map((id) =>
                  entityEditionsFilter(id as EntityId, includeDrafts),
                ),
              ),
              ...(includeArchived ? [] : notArchivedFilters),
            ],
          }
        : entityCountFilter(selector, webScope.webIds, includeArchived);
      // Bulk counted/link pages only need entity IDs and link endpoints:
      // omit `includeEntityTypes` and skip label generation until the final
      // by-ID lookup for displayed groups and examples (`<= maxGroups + maxExamples`).
      const request: QueryEntitySubgraphRequest = {
        filter,
        temporalAxes,
        traversalPaths: [],
        includeDrafts,
        includePermissions: false,
        ...(isLabelLookup ? { includeEntityTypes: "resolved" as const } : {}),
        limit,
        ...(cursor === undefined ? {} : { cursor }),
      };

      const {
        subgraph,
        closedMultiEntityTypes,
        cursor: nextCursor,
      } = deserializeQueryEntitySubgraphResponse(
        (await queryEntitySubgraph(request, signal)).queryEntitySubgraph,
      );
      const entities: HashJoinEntity[] = inPageOrder(
        getEntities(subgraph, false),
        rootOrderOf(subgraph),
      )
        .filter((entity) => includeArchived || !isArchivedEntity(entity))
        .map((entity) => {
          const { entityId } = entity.metadata.recordId;
          const webId = extractWebIdFromEntityId(entityId);
          let label: string | undefined;
          if (isLabelLookup) {
            const closedType = closedTypeIn(
              closedMultiEntityTypes,
              entity.metadata.entityTypeIds,
            );
            const rawLabel =
              closedType === undefined
                ? undefined
                : labelOf(closedType, entity);
            // Join counts always clip display labels at `hashReadLabelPreviewLength`
            // server-side; keeping one extra character preserves `isLongLabel`
            // detection while keeping displayed labels well under
            // `hashEntityReadMaxPayloadBytes`.
            label =
              rawLabel === undefined
                ? undefined
                : rawLabel.length > hashReadLabelPreviewLength + 1
                  ? rawLabel.slice(0, hashReadLabelPreviewLength + 1)
                  : rawLabel;
          }
          const { linkData } = entity;
          return {
            entityId,
            ...(label === undefined ? {} : { label }),
            ...(ownWebIds.has(webId) ? {} : { external: true as const }),
            ...(linkData === undefined
              ? {}
              : {
                  linkData: {
                    leftEntityId: linkData.leftEntityId,
                    rightEntityId: linkData.rightEntityId,
                  },
                }),
          };
        });
      return {
        entities,
        ...(nextCursor === undefined || nextCursor === null
          ? {}
          : { cursor: nextCursor }),
      };
    },
  };
};

/**
 * A count by links' result with each group whose entity couldn't be read
 * marked `external` when the web its id names is outside `ownWebIds`, as a
 * read entity would be: an entity id's first part is its web.
 */
export const markUnreadGroupsExternal = (
  result: HashEntityCountJoinResult,
  ownWebIds: ReadonlySet<WebId>,
): HashEntityCountJoinResult =>
  result.outcome !== "counted" || result.groups === undefined
    ? result
    : {
        ...result,
        groups: result.groups.map((group) =>
          group.kind === "unread" &&
          !ownWebIds.has(
            extractWebIdFromEntityId(group.entity.entityId as EntityId),
          )
            ? { ...group, entity: { ...group.entity, external: true as const } }
            : group,
        ),
      };

/**
 * A count's result, or a refusal when its serialized payload would exceed
 * the browser-to-agent transport limit, as a read over it is refused.
 */
const guardCountPayload = <Result>(
  result: Result,
): Result | HashReadOversized => {
  const payloadBytes = serializedPayloadBytes(result);
  return payloadBytes > hashEntityReadMaxPayloadBytes
    ? { refused: true, payloadBytes }
    : result;
};

/**
 * Brunch's HASH entity count, run in the page: one `summarizeEntities`
 * request over the webs in scope, or with `where` or `groupBy` a count by
 * links (`runHashEntityJoinCount`), read page by page in the same webs and
 * joined here. An input the agent's contract doesn't allow rejects; a failed
 * query, or no user to scope to, settles `{ error }`; a serialized result
 * over `hashEntityReadMaxPayloadBytes`, the browser-to-agent transport limit,
 * settles `{ refused: true, ... }`.
 */
export const createHashEntityCountTool = (
  summarizeEntities: SummarizeEntities,
  currentUser: () => HashWebReadUser | undefined,
  queryEntitySubgraph: QueryEntitySubgraph,
): PetrinautAiAutomaticTool => ({
  toolName: brunchTools.hashCountEntities,
  inputParser: { parse: parseHashEntityCountInput },
  outputParser: { parse: (value) => value },
  execute: async ({ input, signal }) => {
    const countInput = parseHashEntityCountInput(input);
    const user = currentUser();
    const webScope = hashReadWebScope(countInput.webIds, user);
    if ("error" in webScope) {
      return webScope;
    }
    if (countInput.where !== undefined || countInput.groupBy !== undefined) {
      return settlingQueryFailure(signal, async () =>
        guardCountPayload(
          markUnreadGroupsExternal(
            await runHashEntityJoinCount(
              countInput,
              webScope.scope,
              hashJoinGraph(
                summarizeEntities,
                queryEntitySubgraph,
                webScope,
                user,
                {
                  includeDrafts: countInput.includeDrafts === true,
                  includeArchived: countInput.includeArchived === true,
                },
              ),
              signal,
            ),
            ownWebIdsOf(user),
          ),
        ),
      );
    }
    const request = hashEntityCountRequest(countInput, webScope.webIds);
    return settlingQueryFailure(signal, async () =>
      guardCountPayload(
        hashEntityCountResult(
          await summarizeEntities(request, signal),
          webScope,
          user,
        ),
      ),
    );
  },
});

/**
 * Brunch's HASH web read, run in the page from the signed-in user it already
 * holds; it takes no input and makes no request.
 */
export const createHashWebReadTool = (
  currentUser: () => HashWebReadUser | undefined,
): PetrinautAiAutomaticTool => ({
  toolName: brunchTools.hashQueryWebs,
  inputParser: { parse: parseHashWebReadInput },
  outputParser: { parse: (value) => value },
  execute: () => hashWebReadResult(currentUser()),
});

/**
 * The HASH graph reads the page gives Brunch, bound to the page's Apollo client and
 * signed-in user. The list keeps its identity while the user is refetched.
 */
export const useBrunchHashGraphReadTools =
  (): readonly PetrinautAiAutomaticTool[] => {
    const apolloClient = useApolloClient();
    const { authenticatedUser } = useAuthInfo();
    const userRef = useRef(authenticatedUser);
    useEffect(() => {
      userRef.current = authenticatedUser;
    }, [authenticatedUser]);
    return useMemo(() => {
      const queryEntitySubgraph: QueryEntitySubgraph = async (
        request,
        signal,
      ) =>
        (
          await apolloClient.query<
            QueryEntitySubgraphQuery,
            QueryEntitySubgraphQueryVariables
          >({
            query: queryEntitySubgraphQuery,
            variables: { request },
            // Each read reports the editions the graph holds now.
            fetchPolicy: "no-cache",
            context: { fetchOptions: { signal } },
          })
        ).data;
      return [
        createHashEntityReadTool(queryEntitySubgraph, () => userRef.current),
        createHashEntityTypeReadTool(
          async (request, signal) =>
            (
              await apolloClient.query<
                QueryEntityTypesQuery,
                QueryEntityTypesQueryVariables
              >({
                query: queryEntityTypesQuery,
                variables: { request },
                fetchPolicy: "no-cache",
                context: { fetchOptions: { signal } },
              })
            ).data,
          () => userRef.current,
        ),
        createHashWebReadTool(() => userRef.current),
        createHashEntityCountTool(
          async (request, signal) =>
            (
              await apolloClient.query<
                SummarizeEntitiesQuery,
                SummarizeEntitiesQueryVariables
              >({
                query: summarizeEntitiesQuery,
                variables: { request },
                // Each count reports what the graph holds now.
                fetchPolicy: "no-cache",
                context: { fetchOptions: { signal } },
              })
            ).data,
          () => userRef.current,
          queryEntitySubgraph,
        ),
      ];
    }, [apolloClient]);
  };
