/**
 * The contract of the HASH graph reads that HASH's process page runs as the
 * signed-in user for Brunch's HASH agent: the input each read takes, the
 * result and failure the page settles it with, and the traversal rules both
 * sides apply. The agent describes the reads to the model and renders their
 * results; the page builds the queries.
 */

import * as v from "valibot";

import { brunchTools } from "../constants";

/**
 * The base entity id an entity id names, whichever edition: a HASH entity id is
 * `webId~entityUuid`, or `webId~entityUuid~draftId` for a draft edition, while
 * link endpoints always name an entity by its base (live) id. Any other id is
 * returned as is.
 */
export const hashBaseEntityId = (entityId: string) => {
  const parts = entityId.split("~");
  return parts.length === 3 ? `${parts[0]}~${parts[1]}` : entityId;
};

/** How many links an entity read follows when the model names no depth. */
export const hashEntityReadDefaultTraversalDepth = 1;

/**
 * The deepest an entity read follows links. The graph takes at most 10 paths
 * of at most 10 edges, and the page's paths for this depth are 8 chains of 6
 * edges and the 2 link endpoints.
 */
export const hashEntityReadMaxTraversalDepth = 3;

/**
 * The most matches the graph returns for one query, entities or types: the
 * graph server's query limit. One page of an entity read, type read, or count
 * by links holds at most this many.
 */
export const hashEntityReadMaxLimit = 1000;

/**
 * How many matched entities a page holds when the model names no limit. Small
 * enough that a page with its properties usually fits the default token
 * budget: at about 130 tokens an entity on the seeded supply-chain data, 100
 * come to about 13,000. Questions of how many go to the count, not to pages.
 */
export const hashEntityReadDefaultLimit = 100;

/**
 * Maximum UTF-8 byte length of a serialized graph read or count result the
 * browser will POST back to Brunch (kept safely below Brunch's 16 MiB body limit).
 */
export const hashEntityReadMaxPayloadBytes = 12 * 1024 * 1024;

/**
 * The most values one entity read can name in `fullValuesFor`, so a read
 * can't ask the agent to render the same large value over and over.
 */
export const hashEntityReadMaxFullValuesFor = 50;

/** Maximum characters of an entity label rendered in headings before clipping. */
export const hashReadLabelPreviewLength = 200;

/** How many entity types one type-read page holds when the model names no limit. */
export const hashEntityTypeReadDefaultLimit = 50;

/**
 * Default, minimum, and maximum estimated token budget for a single graph
 * read or count tool output. The ceiling stays below the runtime's durable
 * tool-output safety net while letting the agent raise the budget when needed.
 */
export const hashReadDefaultMaxTokens = 20_000;
export const hashReadMinMaxTokens = 1_000;
export const hashReadMaxMaxTokens = 60_000;

/**
 * Default and maximum entities a count by links (`where` or `groupBy`) may
 * read across its counted and link pages before refusing. The ceiling reflects
 * the graph's actor burst limit (100 requests x 1,000 entities/page).
 */
export const hashEntityCountDefaultJoinEntities = 20_000;
export const hashEntityCountMaxJoinEntities = 100_000;

/**
 * Most `where` conditions, link steps in one `where` or `groupBy` path, and
 * distinct link types a count by links may follow. Each distinct link type is
 * one sized and paged read, so these bound the graph requests a join fans out
 * to before any is sent; legitimate joins follow a handful of each.
 */
export const hashEntityCountMaxWhereConditions = 10;
export const hashEntityCountMaxPathSteps = 6;
export const hashEntityCountMaxJoinLinkTypes = 12;

/**
 * Most graph requests (sizes, pages and the label lookup) one count by links
 * may make before settling `incomplete`. A count at `maxJoinEntities` over the
 * most link types needs about `100,000 / 1,000` full pages, one part page and
 * one size per read, and one label lookup: well under this ceiling. Only
 * pathologically small pages reach it.
 */
export const hashEntityCountMaxJoinRequests = 150;

/** Default and maximum entity groups a count by links lists before summing the rest; `(none)` is always listed besides. */
export const hashEntityCountDefaultGroups = 25;
export const hashEntityCountMaxGroups = 500;

/** Default and maximum qualifying entities a count by links lists as examples. */
export const hashEntityCountDefaultExamples = 3;
export const hashEntityCountMaxExamples = 100;

const formatInt = (value: number) => value.toLocaleString("en-US");

const formattedMaxLimit = formatInt(hashEntityReadMaxLimit);
const formattedDefaultLimit = formatInt(hashEntityReadDefaultLimit);
const formattedTypeDefaultLimit = formatInt(hashEntityTypeReadDefaultLimit);
const formattedDefaultMaxTokens = formatInt(hashReadDefaultMaxTokens);
const formattedMinMaxTokens = formatInt(hashReadMinMaxTokens);
const formattedMaxMaxTokens = formatInt(hashReadMaxMaxTokens);
const formattedDefaultJoinEntities = formatInt(
  hashEntityCountDefaultJoinEntities,
);
const formattedMaxJoinEntities = formatInt(hashEntityCountMaxJoinEntities);

const traversalDepthMessage = `traversalDepth is how many links to follow from matched entities: a whole number from 0 to ${hashEntityReadMaxTraversalDepth} (the graph caps traversal paths at depth ${hashEntityReadMaxTraversalDepth}; to go deeper, follow up by entityIds). Omit it for ${hashEntityReadDefaultTraversalDepth}.`;

const entityReadLimitMessage = `limit is how many matched entities one page holds: a whole number from 1 to ${formattedMaxLimit} (use cursor for later pages, or ${brunchTools.hashCountEntities} to count). Omit it for ${formattedDefaultLimit}.`;

const entityTypeReadLimitMessage = `limit is how many entity types one page holds: a whole number from 1 to ${formattedMaxLimit} (cursor pages a read only with allVersions: true, which lists every version of each type, or with exact versioned entityTypeIds). Omit it for ${formattedTypeDefaultLimit}.`;

const maxTokensMessage = `maxTokens is the estimated token budget for this tool's output: a whole number from ${formattedMinMaxTokens} to ${formattedMaxMaxTokens}. Omit it for ${formattedDefaultMaxTokens}.`;

const maxGroupsMessage = `maxGroups is how many entity groups to list before summing the rest ((none) is always listed besides): a whole number from 1 to ${formatInt(hashEntityCountMaxGroups)}. Omit it for ${formatInt(hashEntityCountDefaultGroups)}.`;

const maxExamplesMessage = `maxExamples is how many qualifying entities to list as examples: a whole number from 0 to ${formatInt(hashEntityCountMaxExamples)} (0 for none). Omit it for ${formatInt(hashEntityCountDefaultExamples)}.`;

const maxJoinEntitiesMessage = `maxJoinEntities is the most entities a count by links may read across all counted and link pages: a whole number from 1 to ${formattedMaxJoinEntities}. Omit it for ${formattedDefaultJoinEntities}.`;

const maxTokensSchema = v.optional(
  v.pipe(
    v.number(maxTokensMessage),
    v.integer(maxTokensMessage),
    v.minValue(hashReadMinMaxTokens, maxTokensMessage),
    v.maxValue(hashReadMaxMaxTokens, maxTokensMessage),
    v.description(
      `Estimated token budget for this tool's output, from ${formattedMinMaxTokens} to ${formattedMaxMaxTokens}. Defaults to ${formattedDefaultMaxTokens}; raise it if a narrowed read still exceeds the budget.`,
    ),
  ),
);

/**
 * List length and id length are deliberately unbounded: the page reads as the
 * signed-in user, and the graph enforces its own limits.
 */
const identifiersSchemaWith = ({
  name,
  description,
}: {
  name: string;
  description: string;
}) =>
  v.optional(
    v.pipe(
      v.array(
        v.pipe(
          v.string(),
          v.minLength(1, `Each entry in ${name} must be a non-empty string.`),
        ),
      ),
      v.minLength(1, `${name} cannot be empty; omit it instead.`),
      v.description(description),
    ),
  );

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/**
 * Whether `value` has the shape of a HASH entity id: `webId~entityUuid`, or
 * `webId~entityUuid~draftId` for a draft edition, each part a UUID, as the
 * graph's `EntityId` deserializer requires. The graph fails a whole read on a
 * part that isn't a UUID and silently drops a fourth part.
 */
const isHashEntityIdShape = (value: string) => {
  const parts = value.split("~");
  return (
    (parts.length === 2 || parts.length === 3) &&
    parts.every((part) => uuidPattern.test(part))
  );
};

const entityIdMessage = (value: unknown) =>
  `${JSON.stringify(value)} is not an entity id. An entity id is webId~entityUuid, or webId~entityUuid~draftId for a draft, each part a UUID; copy it exactly from a read.`;

/**
 * One entity id an input names, in either accepted shape, lower-cased: the
 * graph matches ids in any case but returns them in lower case, so ids the
 * tools compare by exact string (a `fullValuesFor` target, a named draft)
 * match what the read returns. Lower-cased before the check, since a failed
 * check followed by a transformation would leave `fullValuesFor`'s union
 * with no option's message to report; the refusal quotes the id lower-cased.
 */
const hashEntityIdSchema = v.pipe(
  v.string((issue) => entityIdMessage(issue.input)),
  v.toLowerCase(),
  v.check(isHashEntityIdShape, (issue) => entityIdMessage(issue.input)),
);

const webIdMessage = (value: unknown) =>
  `${JSON.stringify(value)} is not a web id. A web id is a UUID; ${brunchTools.hashQueryWebs} lists the user's webs and their organizations'.`;

/**
 * One web id an input names, lower-cased: the graph fails a whole read on a
 * web id that isn't a UUID, matches one in any case, but keys its results and
 * the user's webs in lower case, which the page compares by exact string
 * (a count's per-web totals, the user's own web). Lower-cased before the
 * check, as `hashEntityIdSchema` is, so the refusal quotes it lower-cased.
 */
const hashWebIdSchema = v.pipe(
  v.string((issue) => webIdMessage(issue.input)),
  v.toLowerCase(),
  v.check(
    (value) => uuidPattern.test(value),
    (issue) => webIdMessage(issue.input),
  ),
);

const webIdsSchemaWith = ({ description }: { description: string }) =>
  v.optional(
    v.pipe(
      v.array(hashWebIdSchema),
      v.minLength(1, "webIds cannot be empty; omit it instead."),
      v.description(description),
    ),
  );

const baseUrlPattern = /^https?:\/\/\S+\/$/u;
const publishedVersionedUrlPattern = /^https?:\/\/\S+\/v\/[1-9]\d*$/u;
const propertyTypeIdPattern =
  /^https?:\/\/\S+\/v\/[1-9]\d*(?:-draft\.[^\s/]+\.[1-9]\d*)?$/u;

/** Whether `url` is a published versioned Block Protocol URL (excluding draft versions, BE-161). */
export const hashIsPublishedVersionedUrl = (url: string) =>
  publishedVersionedUrlPattern.test(url);

/**
 * Classifies an entity-type selector consistently with `hashEntityTypeSelectorSchema`:
 * HTTP(S) base URL ending in `/`, HTTP(S) published versioned URL, or title.
 */
export const hashEntityTypeSelectorKind = (
  selector: string,
): "baseUrl" | "versionedUrl" | "title" =>
  baseUrlPattern.test(selector)
    ? "baseUrl"
    : publishedVersionedUrlPattern.test(selector)
      ? "versionedUrl"
      : "title";

/**
 * The slug portion of a Block Protocol property-type or entity-type URL,
 * normalised with underscores (`…/property-type/planned-delivery-time/` -> `planned_delivery_time`).
 */
export const hashPropertySlug = (url: string): string | undefined =>
  /\/(?:property|entity)-type\/([^/]+)\//u.exec(url)?.[1]?.replaceAll("-", "_");

/**
 * The base URL of a property, named by its base URL or its versioned
 * propertyTypeId (published or draft), as `hashPropertySelectorSchema` admits:
 * an entity's properties are keyed by base URL in JSONB, whatever version they
 * were saved against.
 */
export const hashPropertyBaseUrl = (property: string) =>
  propertyTypeIdPattern.test(property)
    ? property.replace(/v\/[1-9]\d*(?:-draft\.[^\s/]+\.[1-9]\d*)?$/u, "")
    : property;

const entityTypeSelectorMessage =
  "An entity type URL must be a base URL ending in / (matching all versions, as in …/sales-order/) or a published versioned URL (as in …/sales-order/v/1); pre-release draft type URLs aren't supported in type filters. Copy an entityTypeId from a read, use its base URL, or give the type's title instead.";

/**
 * One entity type to filter or follow: a title, a base URL (matching all
 * versions of that type), or a published versioned URL (matching that version
 * only). Pre-release draft type URLs are refused because Postgres
 * `OntologyTypeVersion::to_sql` does not support draft versions (BE-161).
 */
const hashEntityTypeSelectorSchema = v.pipe(
  v.string(),
  v.minLength(1, "Each entity type selector must be a non-empty string."),
  v.check(
    (selector) =>
      !/^https?:\/\//u.test(selector) ||
      baseUrlPattern.test(selector) ||
      publishedVersionedUrlPattern.test(selector),
    entityTypeSelectorMessage,
  ),
);

const entityTypeIdSelectorMessage =
  "Each entry in entityTypeIds must be an entity type base URL ending in / (as in …/sales-order/) or a published versioned URL (as in …/sales-order/v/1); pre-release draft type URLs aren't supported in type filters. To match by name, pass titles instead.";

/** One entity type URL for `hash_query_entity_types`: base URL or published versioned URL. */
const hashEntityTypeIdSelectorSchema = v.pipe(
  v.string(entityTypeIdSelectorMessage),
  v.check(
    (selector) =>
      baseUrlPattern.test(selector) ||
      publishedVersionedUrlPattern.test(selector),
    entityTypeIdSelectorMessage,
  ),
);

const propertySelectorMessage =
  "A property is named by its base URL, ending in /, as in https://hash.ai/@h/types/property-type/name/, or by its versioned propertyTypeId, as in …/property-type/name/v/1: copy one from an entity read's properties legend or an entity type read. A short name such as name holds within one read only, so it isn't accepted.";

/**
 * One property, by its base URL or its versioned propertyTypeId (published or
 * draft). A short name is refused: it is only the name one read gave it.
 */
const hashPropertySelectorSchema = v.pipe(
  v.string(propertySelectorMessage),
  v.check(
    (property) =>
      baseUrlPattern.test(property) || propertyTypeIdPattern.test(property),
    propertySelectorMessage,
  ),
);

/**
 * `propertyEquals.value` is intentionally limited to primitives (`string |
 * number | boolean`): in the graph store's untagged `Parameter` enum,
 * `Vector(Embedding)` (`Vec<f32>`) is deserialized before `Any(PropertyValue)`,
 * so numeric arrays would be coerced to float32 vectors instead of JSON values.
 */
const propertyValueMessage =
  "value is the property's value to match exactly: a string, number or boolean, in the type the read showed it (a quoted value is a string, a bare one a number).";

const propertyEqualsSchemaWith = ({ subject }: { subject: string }) =>
  v.optional(
    v.pipe(
      v.array(
        v.strictObject({
          property: hashPropertySelectorSchema,
          value: v.union(
            [v.string(), v.number(), v.boolean()],
            propertyValueMessage,
          ),
        }),
      ),
      v.minLength(1, "propertyEquals cannot be empty; omit it instead."),
      v.description(
        `Property values ${subject} must equal, each { property, value }: property is a base URL or versioned propertyTypeId (not a short name); value is a string, number or boolean (arrays and objects are not filterable by exact equality), matched with no case folding or partial match, and only in the type it is stored as: "42" doesn't match 42. Every condition must hold, along with the other filters.`,
      ),
    ),
  );

/** `fields` as one phrase: `a, b and c`, or `a, b or c`. */
export const hashReadFieldList = (
  fields: readonly string[],
  conjunction: "and" | "or",
) =>
  fields.length <= 1
    ? fields.join("")
    : `${fields.slice(0, -1).join(", ")} ${conjunction} ${fields.at(-1)}`;

/**
 * The entity-read input fields that only shape a page, never which entities
 * match: a cursor carries over a change to any of them, and to no other field.
 * `traversalDepth` adds linked entities to a page but never changes the
 * matched roots the graph's cursor pages through.
 */
const entityReadPageFields = [
  "limit",
  "properties",
  "fullValuesFor",
  "traversalDepth",
  "maxTokens",
] as const;

/**
 * The entity-type-read input fields that only shape a page, never which types
 * match: a cursor carries over a change to either, and to no other field.
 */
const entityTypeReadPageFields = ["limit", "maxTokens"] as const;

const offsetMessage = "offset must be a whole number >= 0.";
const pathLimitMessage = "limit must be a whole number >= 1.";

export const hashEntityReadInputSchema = v.strictObject({
  entityTypes: v.optional(
    v.pipe(
      v.array(hashEntityTypeSelectorSchema),
      v.minLength(1, "entityTypes cannot be empty; omit it instead."),
      v.description(
        "Entity types to match: a title such as `Organization` (matches every type with that title in any web and at any version), a type base URL ending in `/` (matches all versions of that type), or a published versioned entityTypeId (matches that version only). Entities of any listed type match.",
      ),
    ),
  ),
  webIds: webIdsSchemaWith({
    description: `Web ids to read from, each the web of a user or organization. Omit for the user's own web and their organizations' webs, as ${brunchTools.hashQueryWebs} lists them.`,
  }),
  entityIds: v.optional(
    v.pipe(
      v.array(hashEntityIdSchema),
      v.minLength(1, "entityIds cannot be empty; omit it instead."),
      v.description(
        "Entity ids to read, copied exactly as earlier reads gave them: `webId~entityUuid`, or `webId~entityUuid~draftId`, which reads that draft. Each is read in the web it names; given webIds too, an entity must also be in one of them.",
      ),
    ),
  ),
  propertyEquals: propertyEqualsSchemaWith({
    subject: "a matched entity's properties",
  }),
  properties: v.optional(
    v.pipe(
      v.array(hashPropertySelectorSchema),
      v.minLength(1, "properties cannot be empty; omit it instead."),
      v.description(
        "Which properties to show for each entity, each a base URL or versioned propertyTypeId (not a short name). Only these (plus any property targeted by fullValuesFor) are returned and listed in the legend; each entity's entityId, editionId, types and link endpoints are always shown.",
      ),
    ),
  ),
  traversalDepth: v.optional(
    v.pipe(
      v.number(traversalDepthMessage),
      v.integer(traversalDepthMessage),
      v.minValue(0, traversalDepthMessage),
      v.maxValue(hashEntityReadMaxTraversalDepth, traversalDepthMessage),
      v.description(
        `How many links to follow from the matched entities, from 0 to ${hashEntityReadMaxTraversalDepth} (graph cap; follow up by entityIds to go deeper). Each link is followed in either direction, so mixed chains such as A → B ← C are included; a matched link entity's own endpoints are included too. 0 returns only the matches. Defaults to ${hashEntityReadDefaultTraversalDepth}.`,
      ),
    ),
  ),
  includeDrafts: v.optional(
    v.pipe(
      v.boolean(),
      v.description(
        "Whether to include draft entities. Defaults to false. An entity id with a draft part reads that draft either way, along with every reached draft link that has the entity that draft belongs to at either end, whichever draft the link itself is (links name the entity, not one of its editions). No other draft is kept, including drafts at those links' other ends, and no draft link is followed from them; link endpoint ids remain intact.",
      ),
    ),
  ),
  includeArchived: v.optional(
    v.pipe(
      v.boolean(),
      v.description(
        "Whether to include archived entities. Defaults to false (excluding both flag-archived entities and property-archived entities such as pages/notifications). Note: the graph SDK still omits flag-archived entities reached only by link traversal, and temporal-archived entities fall outside live queries; read a known archived entity directly by entityIds with includeArchived: true.",
      ),
    ),
  ),
  fullValuesFor: v.optional(
    v.pipe(
      v.array(
        v.union([
          hashEntityIdSchema,
          v.strictObject({
            entityId: hashEntityIdSchema,
            path: v.pipe(
              v.array(v.pipe(v.string(), v.minLength(1))),
              v.minLength(
                1,
                "A fullValuesFor path needs at least one step: the property name (short name, base URL, or versioned propertyTypeId), then any nested keys or array indices.",
              ),
              v.description(
                'Where the part is: the property\'s name as the read shows it (or its base URL or versioned propertyTypeId), then the keys or array positions inside its value, for example ["definition_object", "parameters"] or ["definition_object", "places", "0"].',
              ),
            ),
            offset: v.optional(
              v.pipe(
                v.number(offsetMessage),
                v.integer(offsetMessage),
                v.minValue(0, offsetMessage),
                v.description(
                  "Starting character index for a string value, or starting element/key index for an outlined array or object. Defaults to 0.",
                ),
              ),
            ),
            limit: v.optional(
              v.pipe(
                v.number(pathLimitMessage),
                v.integer(pathLimitMessage),
                v.minValue(1, pathLimitMessage),
                v.description(
                  "Maximum characters to return from a string value, or maximum entries from an outlined array or object. Omit to show up to the output token budget.",
                ),
              ),
            ),
          }),
        ]),
      ),
      v.minLength(1, "fullValuesFor cannot be empty; omit it instead."),
      v.maxLength(
        hashEntityReadMaxFullValuesFor,
        `fullValuesFor names at most ${hashEntityReadMaxFullValuesFor} values; split the rest across further reads.`,
      ),
      v.description(
        `Values to show where the read would otherwise summarise them (> 500 B), at most ${hashEntityReadMaxFullValuesFor}: an entity id for all that entity's values, or { entityId, path, offset?, limit? } for one value or a slice of one. An entity id without a draft part names every edition of that entity the read returns, its drafts included; a draft's id names that draft only. Neither changes which entities are read: read them by entityIds too.`,
      ),
    ),
  ),
  limit: v.optional(
    v.pipe(
      v.number(entityReadLimitMessage),
      v.integer(entityReadLimitMessage),
      v.minValue(1, entityReadLimitMessage),
      v.maxValue(hashEntityReadMaxLimit, entityReadLimitMessage),
      v.description(
        `How many matched entities one page holds, from 1 to ${formattedMaxLimit}; entities reached by following links come on top. Defaults to ${formattedDefaultLimit}.`,
      ),
    ),
  ),
  cursor: v.optional(
    v.pipe(
      v.string(),
      v.minLength(1),
      v.description(
        `The cursor a full page gave, copied exactly, to read the next page of the same read at the same snapshot time. Only ${hashReadFieldList(entityReadPageFields, "and")} may change between pages. A cursor is refused with an error when the read would match a different set of entities: any other field changed, or, for a read without webIds or entityIds, a change in the user's webs. The same read restated (lists reordered or repeated, a default spelled out) is accepted. Omit it to read the first page.`,
      ),
    ),
  ),
  maxTokens: maxTokensSchema,
});

export type HashEntityReadInput = v.InferOutput<
  typeof hashEntityReadInputSchema
>;

/** The entity-read input fields that only shape a page (`entityReadPageFields`). */
export const hashEntityReadPageFields: readonly (keyof HashEntityReadInput &
  (typeof entityReadPageFields)[number])[] = entityReadPageFields;

export const parseHashEntityReadInput = (input: unknown): HashEntityReadInput =>
  v.parse(hashEntityReadInputSchema, input);

/**
 * What paging a type read with `allVersions: true` costs: it no longer reads
 * latest versions only.
 */
const allVersionsPagingCaveat =
  "allVersions: true returns every version of each type, so the same type appears once per version";

/**
 * Whether a type read matches each type's latest version only: unless
 * `allVersions` is true or every `entityTypeIds` entry names an exact
 * published version. The graph can't combine a cursor with latest-version
 * filtering (H-1442), so only a read that isn't latest-only can page.
 */
export const hashEntityTypeReadLatestOnly = ({
  entityTypeIds,
  allVersions,
}: {
  readonly entityTypeIds?: readonly string[];
  readonly allVersions?: boolean;
}) =>
  allVersions !== true &&
  (entityTypeIds === undefined ||
    !entityTypeIds.every(
      (id) => hashEntityTypeSelectorKind(id) === "versionedUrl",
    ));

const typeCursorRequiresAllVersionsMessage = `A type read takes a cursor only with allVersions: true or exact published versioned entityTypeIds, because the graph does not support cursors with latest-version filtering. To keep latest versions only, raise limit up to ${formattedMaxLimit} or narrow by titles, entityTypeIds or webIds instead; ${allVersionsPagingCaveat}.`;

export const hashEntityTypeReadInputSchema = v.pipe(
  v.strictObject({
    entityTypeIds: v.optional(
      v.pipe(
        v.array(hashEntityTypeIdSelectorSchema),
        v.minLength(1, "entityTypeIds cannot be empty; omit it instead."),
        v.description(
          `Entity types to read by URL: a published versioned URL (for example from ${brunchTools.hashQueryEntities}) reads that exact version; a base URL ending in \`/\` reads its latest version (or every version when allVersions: true).`,
        ),
      ),
    ),
    titles: identifiersSchemaWith({
      name: "titles",
      description:
        "Entity type titles to match, for example `Sales Order`. Matches the latest version of each type by default (or every version when allVersions: true).",
    }),
    webIds: webIdsSchemaWith({
      description:
        "Web ids whose own entity types to list. Most types live in HASH's shared webs, not the user's or their organizations'.",
    }),
    allVersions: v.optional(
      v.pipe(
        v.boolean(),
        v.description(
          `Whether to include historical versions of matching types instead of only the latest version, so the same type appears once per version. Defaults to false. Paging with cursor needs it (or exact versioned entityTypeIds), because the graph does not support cursors with latest-version filtering; to keep latest versions only, raise limit up to ${formattedMaxLimit} or narrow by titles, entityTypeIds or webIds instead.`,
        ),
      ),
    ),
    limit: v.optional(
      v.pipe(
        v.number(entityTypeReadLimitMessage),
        v.integer(entityTypeReadLimitMessage),
        v.minValue(1, entityTypeReadLimitMessage),
        v.maxValue(hashEntityReadMaxLimit, entityTypeReadLimitMessage),
        v.description(
          `How many entity types one page holds, from 1 to ${formattedMaxLimit}. Defaults to ${formattedTypeDefaultLimit}.`,
        ),
      ),
    ),
    cursor: v.optional(
      v.pipe(
        v.string(),
        v.minLength(1),
        v.description(
          `The cursor a full type-read page gave (when allVersions: true or reading exact versioned entityTypeIds), copied exactly, to read the next page of the same read. Only ${hashReadFieldList(entityTypeReadPageFields, "and")} may change between pages: a cursor carried to a read with any other field changed is refused with an error. The same read restated (lists reordered or repeated, a default spelled out) is accepted. Omit it to read the first page.`,
        ),
      ),
    ),
    maxTokens: maxTokensSchema,
  }),
  v.check(
    (input) =>
      input.cursor === undefined || !hashEntityTypeReadLatestOnly(input),
    typeCursorRequiresAllVersionsMessage,
  ),
);

export type HashEntityTypeReadInput = v.InferOutput<
  typeof hashEntityTypeReadInputSchema
>;

/** The entity-type-read input fields that only shape a page (`entityTypeReadPageFields`). */
export const hashEntityTypeReadPageFields: readonly (keyof HashEntityTypeReadInput &
  (typeof entityTypeReadPageFields)[number])[] = entityTypeReadPageFields;

export const parseHashEntityTypeReadInput = (
  input: unknown,
): HashEntityTypeReadInput => v.parse(hashEntityTypeReadInputSchema, input);

const emptyPathMessage =
  "A where path needs at least one link step, each { linkType, direction }.";

const emptyGroupByPathMessage =
  "A groupBy path needs at least one link step, each { linkType, direction }.";

const longPathMessage = `A where or groupBy path follows at most ${hashEntityCountMaxPathSteps} link steps: count across fewer hops.`;

const manyWhereConditionsMessage = `where takes at most ${hashEntityCountMaxWhereConditions} conditions: drop or merge some.`;

/** One link followed from an entity, to the entity at the link's other end. */
const hashEntityCountStepSchema = v.strictObject({
  linkType: v.pipe(
    hashEntityTypeSelectorSchema,
    v.description(
      "The link entity type to follow: a title such as `Has Customer`, a type base URL ending in `/`, or a published versioned entityTypeId.",
    ),
  ),
  direction: v.pipe(
    v.picklist(["outgoing", "incoming"]),
    v.description(
      "outgoing follows links whose left (source) entity is this one to their right (target) entity; incoming follows links whose right (target) entity is this one back to their left (source) entity.",
    ),
  ),
});

export type HashEntityCountStep = v.InferOutput<
  typeof hashEntityCountStepSchema
>;

const hashEntityCountWhereConditionSchema = v.strictObject({
  path: v.pipe(
    v.array(hashEntityCountStepSchema),
    v.minLength(1, emptyPathMessage),
    v.maxLength(hashEntityCountMaxPathSteps, longPathMessage),
    v.description(
      "One or more link steps from each counted entity, each { linkType, direction }; each later step follows links from the entities the previous step reached.",
    ),
  ),
  exists: v.pipe(
    v.boolean(),
    v.description(
      "true counts an entity when the path reaches at least one entity; false counts it when the path reaches none.",
    ),
  ),
});

export type HashEntityCountWhereCondition = v.InferOutput<
  typeof hashEntityCountWhereConditionSchema
>;

const hashEntityCountGroupBySchema = v.union([
  hashEntityCountStepSchema,
  v.strictObject({
    path: v.pipe(
      v.array(hashEntityCountStepSchema),
      v.minLength(1, emptyGroupByPathMessage),
      v.maxLength(hashEntityCountMaxPathSteps, longPathMessage),
      v.description(
        "One or more link steps from each qualifying entity to the entity to group by.",
      ),
    ),
  }),
]);

export const hashEntityCountInputSchema = v.strictObject({
  entityTypes: v.optional(
    v.pipe(
      v.array(hashEntityTypeSelectorSchema),
      v.minLength(1, "entityTypes cannot be empty; omit it instead."),
      v.description(
        "Entity types to count: a title such as `Sales Order` (matches every type with that title at any version), a type base URL ending in `/` (matches all versions of that type), or a published versioned entityTypeId (matches that version only). Entities of any listed type are counted. Omit to count every entity, links included.",
      ),
    ),
  ),
  propertyEquals: propertyEqualsSchemaWith({
    subject: "a counted entity's properties",
  }),
  webIds: webIdsSchemaWith({
    description: `Web ids to count in. Omit for the user's own web and their organizations' webs, as ${brunchTools.hashQueryWebs} lists them. With where or groupBy, the links followed are read in the same webs; the grouped entities are read by id, in whichever web each is.`,
  }),
  includeDrafts: v.optional(
    v.pipe(
      v.boolean(),
      v.description(
        "Whether to include draft entities. Defaults to false. Plain counts count live and draft editions separately (as HASH summarizes them); counts with where or groupBy deduplicate by base entity ID (preferring the draft edition) so an entity with both live and draft editions is counted once.",
      ),
    ),
  ),
  includeArchived: v.optional(
    v.pipe(
      v.boolean(),
      v.description("Whether to include archived entities. Defaults to false."),
    ),
  ),
  where: v.optional(
    v.pipe(
      v.union([
        hashEntityCountWhereConditionSchema,
        v.pipe(
          v.array(hashEntityCountWhereConditionSchema),
          v.minLength(1, "where cannot be empty; omit it instead."),
          v.maxLength(
            hashEntityCountMaxWhereConditions,
            manyWhereConditionsMessage,
          ),
        ),
      ]),
      v.description(
        `Count only the entities for which a path of links (or every condition in a list of up to ${hashEntityCountMaxWhereConditions} paths) does, or does not, reach some entity. A link reaches its other end even when that entity is archived (includeArchived doesn't apply to it) or otherwise can't be read. Paths take at most ${hashEntityCountMaxPathSteps} steps; where and groupBy together follow at most ${hashEntityCountMaxJoinLinkTypes} distinct link types.`,
      ),
    ),
  ),
  groupBy: v.optional(
    v.pipe(
      hashEntityCountGroupBySchema,
      v.description(
        'Group the qualifying entities by the entity reached along one link step ({ linkType: "Has Customer", direction: "outgoing" }) or a multi-step { path: [...] }.',
      ),
    ),
  ),
  maxGroups: v.optional(
    v.pipe(
      v.number(maxGroupsMessage),
      v.integer(maxGroupsMessage),
      v.minValue(1, maxGroupsMessage),
      v.maxValue(hashEntityCountMaxGroups, maxGroupsMessage),
      v.description(
        `How many largest entity groups to list before summing the rest, from 1 to ${formatInt(hashEntityCountMaxGroups)}. Defaults to ${formatInt(hashEntityCountDefaultGroups)}. The (none) group, for entities linked to none, is always listed and never summed.`,
      ),
    ),
  ),
  maxExamples: v.optional(
    v.pipe(
      v.number(maxExamplesMessage),
      v.integer(maxExamplesMessage),
      v.minValue(0, maxExamplesMessage),
      v.maxValue(hashEntityCountMaxExamples, maxExamplesMessage),
      v.description(
        `How many qualifying entities to list as examples, from 0 to ${formatInt(hashEntityCountMaxExamples)} (0 for none). Defaults to ${formatInt(hashEntityCountDefaultExamples)}.`,
      ),
    ),
  ),
  maxJoinEntities: v.optional(
    v.pipe(
      v.number(maxJoinEntitiesMessage),
      v.integer(maxJoinEntitiesMessage),
      v.minValue(1, maxJoinEntitiesMessage),
      v.maxValue(hashEntityCountMaxJoinEntities, maxJoinEntitiesMessage),
      v.description(
        `Maximum counted and link entities a count by links may read across all pages before refusing, from 1 to ${formattedMaxJoinEntities}. Defaults to ${formattedDefaultJoinEntities}.`,
      ),
    ),
  ),
  maxTokens: maxTokensSchema,
});

export type HashEntityCountInput = v.InferOutput<
  typeof hashEntityCountInputSchema
>;

export const parseHashEntityCountInput = (
  input: unknown,
): HashEntityCountInput => v.parse(hashEntityCountInputSchema, input);

/** Normalizes single or multi-condition `where` into a condition array. */
export const hashEntityCountWhereConditions = (
  where: HashEntityCountInput["where"],
): readonly HashEntityCountWhereCondition[] =>
  where === undefined ? [] : Array.isArray(where) ? where : [where];

/** Normalizes a single-step or multi-step `groupBy` into its ordered steps. */
export const hashEntityCountGroupByPath = (
  groupBy: HashEntityCountInput["groupBy"],
): readonly HashEntityCountStep[] =>
  groupBy === undefined ? [] : "path" in groupBy ? groupBy.path : [groupBy];

export const hashWebReadInputSchema = v.strictObject({});

export const parseHashWebReadInput = (input: unknown) =>
  v.parse(hashWebReadInputSchema, input);

/**
 * A read whose query failed in HASH's page: the page settles the call with
 * the failure's message rather than failing it, so the model can read why.
 */
export const hashReadFailureSchema = v.object({ error: v.string() });

export type HashReadFailure = v.InferOutput<typeof hashReadFailureSchema>;

/**
 * Which webs a read or count covered: the user's own and organization webs
 * when the input named none (`default`), else the webs it named (`named`).
 */
const hashWebScopeSchema = v.picklist(["default", "named"]);

export type HashWebScope = v.InferOutput<typeof hashWebScopeSchema>;

const countSchema = v.pipe(v.number(), v.integer(), v.minValue(0));

/**
 * Settled by HASH's page when a read's or count's serialized payload would
 * exceed the browser-to-agent transport limit, so the model receives a
 * refusal instead of an HTTP 413 transport failure. A count settles exactly
 * this; each read adds what it held.
 */
export const hashReadOversizedSchema = v.object({
  refused: v.literal(true),
  payloadBytes: countSchema,
});

export type HashReadOversized = v.InferOutput<typeof hashReadOversizedSchema>;

/** An entity read's oversized refusal, with how many entities it held. */
export const hashEntityReadOversizedSchema = v.object({
  ...hashReadOversizedSchema.entries,
  matched: countSchema,
  linked: countSchema,
});

export type HashEntityReadOversized = v.InferOutput<
  typeof hashEntityReadOversizedSchema
>;

/** An entity type read's oversized refusal, with how many types it held. */
export const hashEntityTypeReadOversizedSchema = v.object({
  ...hashReadOversizedSchema.entries,
  types: countSchema,
});

export type HashEntityTypeReadOversized = v.InferOutput<
  typeof hashEntityTypeReadOversizedSchema
>;

/** One entity as HASH's page returns it: every field comes from the same returned edition. */
const hashEntitySchema = v.object({
  entityId: v.string(),
  /** The entity's name as HASH labels it, where it has one. */
  label: v.optional(v.string()),
  editionId: v.string(),
  webId: v.string(),
  /**
   * Set when the entity's web is neither the user's own nor one of their
   * organizations', however it was reached; the page decides, since it knows
   * the user's webs. Absent from pages that predate it.
   */
  external: v.optional(v.literal(true)),
  entityTypeIds: v.array(v.string()),
  properties: v.record(v.string(), v.unknown()),
  draft: v.boolean(),
  matched: v.boolean(),
  linkData: v.optional(
    v.object({
      leftEntityId: v.string(),
      rightEntityId: v.string(),
      /**
       * Set when the link's left (or right) entity was not returned and the
       * web its id names is neither the user's own nor one of their
       * organizations'; the page decides, since it knows the user's webs.
       * Absent from pages that predate it.
       */
      leftEntityExternal: v.optional(v.literal(true)),
      rightEntityExternal: v.optional(v.literal(true)),
    }),
  ),
});

export const hashEntityReadResultSchema = v.object({
  /** Candidate definitions selected by key matches, not per-value applicability. */
  propertyTypes: v.array(
    v.object({
      baseUrl: v.string(),
      propertyTypeId: v.string(),
      title: v.string(),
      description: v.optional(v.string()),
    }),
  ),
  /** The title of each entity type the entities carry. */
  entityTypes: v.array(
    v.object({ entityTypeId: v.string(), title: v.string() }),
  ),
  entities: v.array(hashEntitySchema),
  /**
   * Set when the page holds as many matches as its limit, so more may match:
   * where the next page starts, as the page encoded it (including page 1's
   * resolved snapshot time). Opaque to the agent and the model, which pass it
   * back unchanged as the next read's `cursor`.
   */
  cursor: v.optional(v.pipe(v.string(), v.minLength(1))),
});

export type HashEntityReadResult = v.InferOutput<
  typeof hashEntityReadResultSchema
>;

const hashEntityTypeSchema = v.object({
  entityTypeId: v.string(),
  title: v.string(),
  description: v.optional(v.string()),
  /**
   * Set when the type's web is neither the user's own nor one of their
   * organizations' (HASH's shared webs included), or the type was fetched
   * from outside HASH; the page decides, since it knows the user's webs.
   * Absent from pages that predate it.
   */
  external: v.optional(v.literal(true)),
  properties: v.array(
    v.object({
      baseUrl: v.string(),
      title: v.optional(v.string()),
      description: v.optional(v.string()),
    }),
  ),
  links: v.array(
    v.object({
      linkEntityTypeId: v.string(),
      title: v.optional(v.string()),
      destinationEntityTypeIds: v.optional(v.array(v.string())),
    }),
  ),
});

export const hashEntityTypeReadResultSchema = v.object({
  entityTypes: v.array(hashEntityTypeSchema),
  /**
   * Set when more types match and the read can page (it isn't latest-only,
   * `hashEntityTypeReadLatestOnly`): where the next page starts, as the page
   * encoded it. Opaque to the agent and the model, which pass it back
   * unchanged as the next read's `cursor`.
   */
  cursor: v.optional(v.pipe(v.string(), v.minLength(1))),
  /**
   * Set when a `version == "latest"` type read stopped at `limit` (the graph
   * cannot combine `version == "latest"` with `after` cursors, H-1442).
   */
  hasMore: v.optional(v.literal(true)),
});

export type HashEntityTypeReadResult = v.InferOutput<
  typeof hashEntityTypeReadResultSchema
>;

const hashWebKindSchema = v.picklist(["user", "organization"]);

export const hashWebReadResultSchema = v.object({
  webs: v.array(
    v.object({
      webId: v.string(),
      kind: hashWebKindSchema,
      shortname: v.optional(v.string()),
      name: v.optional(v.string()),
    }),
  ),
});

export type HashWebReadResult = v.InferOutput<typeof hashWebReadResultSchema>;

/**
 * An exact count of the entities a count's filters match that the signed-in
 * user may see, by each entity's direct types and by web; it lists none.
 */
export const hashEntityCountResultSchema = v.object({
  count: countSchema,
  webScope: hashWebScopeSchema,
  /**
   * Each direct type a counted entity carries; an entity of several types is
   * counted under each.
   */
  entityTypes: v.array(
    v.object({
      entityTypeId: v.string(),
      title: v.optional(v.string()),
      count: countSchema,
    }),
  ),
  /** Every web counted in, named where the page knows it, with its count. */
  webs: v.array(
    v.object({
      webId: v.string(),
      kind: v.optional(hashWebKindSchema),
      shortname: v.optional(v.string()),
      name: v.optional(v.string()),
      count: countSchema,
    }),
  ),
});

export type HashEntityCountResult = v.InferOutput<
  typeof hashEntityCountResultSchema
>;

/**
 * How many entities a count by links reads, or would read, of one kind: the
 * counted entities (`counted`), the links of one type it follows (`link`), the
 * displayed grouped entities it labels (`grouped`), or displayed entities
 * (examples, or examples and groups) it labels (`labelled`).
 */
const hashEntityCountJoinCountedReadSchema = v.object({
  role: v.literal("counted"),
  /** The entity types counted: the input's selectors (empty for an untyped count). */
  entityTypes: v.array(v.string()),
  entities: countSchema,
});

const hashEntityCountJoinReadSchema = v.variant("role", [
  hashEntityCountJoinCountedReadSchema,
  v.object({
    role: v.picklist(["grouped", "labelled"]),
    /** Empty: these entities are read by id, not by type. */
    entityTypes: v.array(v.string()),
    entities: countSchema,
  }),
  v.object({
    role: v.literal("link"),
    /** The one link type read. */
    entityTypes: v.strictTuple([v.string()]),
    entities: countSchema,
    /**
     * Whether the read took only the links at the counted entity types (where
     * the count follows this link type only as its first step, in one
     * direction), rather than every link of the type in the webs counted.
     */
    limitedToCountedTypes: v.boolean(),
  }),
]);

/**
 * A qualifying entity, or a grouped one, as a count by links names it: by id,
 * with its label where it has one, marked `external` when it is in neither the
 * user's own web nor one of their organizations'.
 */
const hashEntityCountJoinEntitySchema = v.object({
  entityId: v.string(),
  label: v.optional(v.string()),
  external: v.optional(v.literal(true)),
});

export type HashEntityCountJoinRead = v.InferOutput<
  typeof hashEntityCountJoinReadSchema
>;

export type HashEntityCountJoinEntity = v.InferOutput<
  typeof hashEntityCountJoinEntitySchema
>;

/**
 * One group of a count by links with `groupBy`: the qualifying entities
 * reaching one entity that was read (`entity`), one that could not be read by
 * its id (`unread`: hidden from the user, archived, or a draft, so it has no
 * label), or none at all (`none`).
 */
const hashEntityCountJoinGroupSchema = v.variant("kind", [
  v.object({
    kind: v.literal("entity"),
    entity: hashEntityCountJoinEntitySchema,
    count: countSchema,
  }),
  v.object({
    kind: v.literal("unread"),
    entity: v.pick(hashEntityCountJoinEntitySchema, ["entityId", "external"]),
    count: countSchema,
  }),
  v.object({ kind: v.literal("none"), count: countSchema }),
]);

export type HashEntityCountJoinGroup = v.InferOutput<
  typeof hashEntityCountJoinGroupSchema
>;

/**
 * The result of a count by links (`where` or `groupBy`), which the page reads
 * page by page and joins itself: `counted` with the count; `sized`, settled at
 * 0 from sizes alone, without reading; `refused` before reading, because the
 * counted and link entities exceed the effective `maxJoinEntities` limit; or
 * `incomplete`, when a read failed or the budget ran out part-way, which
 * carries no count.
 */
export const hashEntityCountJoinResultSchema = v.variant("outcome", [
  v.object({
    outcome: v.literal("counted"),
    webScope: hashWebScopeSchema,
    /** How many counted entities were read before applying `where`. */
    ofType: countSchema,
    /** How many of them qualified under `where`, or all of them without it. */
    count: countSchema,
    /**
     * With `groupBy`: the largest groups, most first, each by the reached
     * group entity, then the `none` group for those linked to none.
     */
    groups: v.optional(v.array(hashEntityCountJoinGroupSchema)),
    /** The entity groups past those listed: how many, and their counts summed. Never includes the `(none)` group, which `groups` always lists. */
    otherGroups: v.optional(
      v.object({ groups: countSchema, count: countSchema }),
    ),
    examples: v.array(hashEntityCountJoinEntitySchema),
    reads: v.array(hashEntityCountJoinReadSchema),
    requests: countSchema,
  }),
  v.object({
    outcome: v.literal("sized"),
    webScope: hashWebScopeSchema,
    /** No entity qualifies. */
    count: v.literal(0),
    /**
     * The first step, in `where` order, of an `exists: true` condition whose
     * link type had no links to follow, so no counted entity can qualify.
     */
    stepWithoutLinks: hashEntityCountStepSchema,
    /**
     * How many counted entities there are, first, then the links of each type
     * followed, by their sizes: none was read.
     */
    sized: v.tupleWithRest(
      [hashEntityCountJoinCountedReadSchema],
      hashEntityCountJoinReadSchema,
    ),
    requests: countSchema,
  }),
  v.object({
    outcome: v.literal("refused"),
    /** How many counted and link entities the count would read. */
    reads: v.array(hashEntityCountJoinReadSchema),
    requests: countSchema,
  }),
  v.object({
    outcome: v.literal("incomplete"),
    /** What stopped it, as a sentence. */
    reason: v.string(),
    /** What had been read when it stopped. */
    reads: v.array(hashEntityCountJoinReadSchema),
    requests: countSchema,
  }),
]);

export type HashEntityCountJoinResult = v.InferOutput<
  typeof hashEntityCountJoinResultSchema
>;
