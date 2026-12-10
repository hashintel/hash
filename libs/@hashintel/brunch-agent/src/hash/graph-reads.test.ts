import * as v from "valibot";
import { expect, test } from "vitest";

import { brunchTools } from "../constants";
import {
  hashEntityCountDefaultExamples,
  hashEntityCountDefaultGroups,
  hashEntityCountDefaultJoinEntities,
  hashEntityCountGroupByPath,
  hashEntityCountJoinResultSchema,
  hashEntityCountMaxExamples,
  hashEntityCountMaxGroups,
  hashEntityCountMaxJoinEntities,
  hashEntityCountMaxPathSteps,
  hashEntityCountMaxWhereConditions,
  hashReadOversizedSchema,
  hashEntityCountResultSchema,
  hashEntityCountWhereConditions,
  hashEntityReadDefaultLimit,
  hashEntityReadMaxFullValuesFor,
  hashEntityReadMaxLimit,
  hashEntityReadMaxTraversalDepth,
  hashEntityReadOversizedSchema,
  hashEntityTypeReadDefaultLimit,
  hashEntityTypeReadLatestOnly,
  hashEntityTypeReadOversizedSchema,
  hashEntityTypeReadResultSchema,
  hashEntityTypeSelectorKind,
  hashIsPublishedVersionedUrl,
  hashPropertyBaseUrl,
  hashPropertySlug,
  hashReadDefaultMaxTokens,
  hashReadFieldList,
  hashReadLabelPreviewLength,
  hashReadMaxMaxTokens,
  hashReadMinMaxTokens,
  parseHashEntityCountInput,
  parseHashEntityReadInput,
  parseHashEntityTypeReadInput,
  hashEntityCountInputSchema,
  hashEntityReadInputSchema,
  hashEntityTypeReadInputSchema,
  parseHashWebReadInput,
} from "./graph-reads";

const webId = "7bb3aed2-1d4c-447b-bc75-6ca7028a9b5a";
const entityUuid = "00205302-75cd-5859-a8ac-e276c00dd6bf";
const draftId = "4d7c1a2e-9b3f-4c8e-a1d2-5e6f7a8b9c0d";

test("an entity read follows whole numbers of links, from none up to the maximum, with an actionable error", () => {
  for (const traversalDepth of [0, hashEntityReadMaxTraversalDepth])
    expect(parseHashEntityReadInput({ traversalDepth })).toEqual({
      traversalDepth,
    });
  for (const traversalDepth of [-1, hashEntityReadMaxTraversalDepth + 1, 1.5])
    expect(() => parseHashEntityReadInput({ traversalDepth })).toThrow(
      /traversalDepth.*0 to 3.*entityIds/u,
    );
});

test.each([
  ["entity read", parseHashEntityReadInput, { webIds: [webId] }, "webIds"],
  ["entity count", parseHashEntityCountInput, { webIds: [webId] }, "webIds"],
  [
    "entity type read",
    parseHashEntityTypeReadInput,
    { entityTypeIds: ["https://hash.ai/@h/types/entity-type/user/v/7"] },
    "entityTypeIds",
  ],
  [
    "entity type read by titles",
    parseHashEntityTypeReadInput,
    { titles: ["Sales Order"] },
    "titles",
  ],
] as const)(
  "an %s takes lists of ids, and refuses an empty list with guidance, an empty entry or a key it doesn't define",
  (_read, parse, valid, listKey) => {
    expect(parse(valid)).toEqual(valid);
    expect(() => parse({ [listKey]: [] })).toThrow(/omit it instead/u);
    expect(() => parse({ [listKey]: [""] })).toThrow(
      /non-empty|base URL|is not a web id/u,
    );
    expect(() => parse({ ...valid, unknown: true })).toThrow(/Invalid key/u);
  },
);

test.each([
  ["entity read", parseHashEntityReadInput],
  ["entity count", parseHashEntityCountInput],
  ["entity type read", parseHashEntityTypeReadInput],
] as const)(
  "an %s refuses a web id that is not a UUID, naming the value and where valid ones are listed",
  (_read, parse) => {
    for (const malformed of ["alice-web", "", `${webId}~${entityUuid}`])
      expect(() => parse({ webIds: [webId, malformed] })).toThrow(
        `${JSON.stringify(malformed)} is not a web id. A web id is a UUID; ${brunchTools.hashQueryWebs} lists the user's webs and their organizations'.`,
      );
  },
);

test.each([
  ["entity read", parseHashEntityReadInput],
  ["entity count", parseHashEntityCountInput],
  ["entity type read", parseHashEntityTypeReadInput],
] as const)(
  "an %s accepts a web id in either case and lower-cases it",
  (_read, parse) => {
    expect(parse({ webIds: [webId] })).toEqual({ webIds: [webId] });
    expect(parse({ webIds: [webId.toUpperCase()] })).toEqual({
      webIds: [webId],
    });
  },
);

test("an entity read accepts entityTypes by title, base URL or published versioned URL, and rejects draft or malformed type URLs", () => {
  const valid = {
    entityTypes: [
      "Sales Order",
      "https://hash.ai/@acme/types/entity-type/sales-order/",
      "https://hash.ai/@acme/types/entity-type/sales-order/v/12",
    ],
  };
  expect(parseHashEntityReadInput(valid)).toEqual(valid);
  for (const bad of [
    "https://hash.ai/@acme/types/entity-type/sales-order/v/0",
    "https://hash.ai/@acme/types/entity-type/sales-order/v/2-draft.lane.5",
    "http://localhost:3000/@acme/types/entity-type/sales-order",
  ]) {
    expect(() => parseHashEntityReadInput({ entityTypes: [bad] })).toThrow(
      /base URL ending in \/.*published versioned URL/u,
    );
  }
});

test("an entity read names values to show by entity id, or by entity id and path with optional offset and limit", () => {
  const entityId = `${webId}~${entityUuid}`;
  const byPath = { entityId, path: ["definition_object", "places", "0"] };
  const byPagedPath = {
    entityId,
    path: ["notes"],
    offset: 0,
    limit: 4000,
  };
  expect(
    parseHashEntityReadInput({
      fullValuesFor: [entityId, byPath, byPagedPath],
    }),
  ).toEqual({ fullValuesFor: [entityId, byPath, byPagedPath] });
  for (const entry of [
    { entityId, path: [] },
    { entityId, path: [""] },
    { entityId },
    { entityId: "", path: ["title"] },
    { entityId, path: ["title"], offset: -1 },
    { entityId, path: ["title"], offset: 1.5 },
    { entityId, path: ["title"], limit: 0 },
    { entityId, path: ["title"], limit: 1.5 },
    { entityId, path: ["title"], extra: true },
    "",
  ])
    expect(() => parseHashEntityReadInput({ fullValuesFor: [entry] })).toThrow(
      /Invalid|offset|limit|at least one step|is not an entity id/u,
    );
  expect(() => parseHashEntityReadInput({ fullValuesFor: [] })).toThrow(
    /omit it instead/u,
  );
});

test.each([
  ["no tilde", "foo"],
  ["an empty entity part", `${webId}~`],
  ["an entity part that is not a UUID", `${webId}~notauuid`],
  ["a draft part that is not a UUID", `${webId}~${entityUuid}~x`],
  ["four parts", `${webId}~${entityUuid}~${draftId}~${draftId}`],
  ["a web part that is not a UUID", `alice-web~${entityUuid}`],
  ["an empty string", ""],
])(
  "an entity read refuses an entity id with %s in entityIds and both forms of fullValuesFor, naming the value and the accepted shapes",
  (_shape, malformed) => {
    // A substring: the message names the value exactly, then the shapes.
    const message = `${JSON.stringify(malformed)} is not an entity id. An entity id is webId~entityUuid, or webId~entityUuid~draftId for a draft, each part a UUID; copy it exactly from a read.`;
    for (const input of [
      { entityIds: [malformed] },
      { fullValuesFor: [malformed] },
      { fullValuesFor: [{ entityId: malformed, path: ["notes"] }] },
    ])
      expect(() => parseHashEntityReadInput(input)).toThrow(message);
  },
);

test("an entity read accepts a live or draft entity id and lower-cases it, wherever it names one", () => {
  const live = `${webId}~${entityUuid}`;
  const draft = `${webId}~${entityUuid}~${draftId}`;
  expect(
    parseHashEntityReadInput({
      entityIds: [live, draft],
      fullValuesFor: [live, { entityId: draft, path: ["notes"] }],
    }),
  ).toEqual({
    entityIds: [live, draft],
    fullValuesFor: [live, { entityId: draft, path: ["notes"] }],
  });
  expect(
    parseHashEntityReadInput({
      entityIds: [draft.toUpperCase()],
      fullValuesFor: [
        live.toUpperCase(),
        { entityId: draft.toUpperCase(), path: ["notes"] },
      ],
    }),
  ).toEqual({
    entityIds: [draft],
    fullValuesFor: [live, { entityId: draft, path: ["notes"] }],
  });
});

test(`an entity read names at most ${hashEntityReadMaxFullValuesFor} values to show`, () => {
  const entries = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      entityId: `${webId}~${entityUuid}`,
      path: ["notes"],
      offset: index,
    }));
  expect(
    parseHashEntityReadInput({
      fullValuesFor: entries(hashEntityReadMaxFullValuesFor),
    }).fullValuesFor,
  ).toHaveLength(hashEntityReadMaxFullValuesFor);
  expect(() =>
    parseHashEntityReadInput({
      fullValuesFor: entries(hashEntityReadMaxFullValuesFor + 1),
    }),
  ).toThrow(
    `fullValuesFor names at most ${hashEntityReadMaxFullValuesFor} values; split the rest across further reads.`,
  );
});

test("an entity read pages by a limit of 1 to the maximum, optional includeArchived, maxTokens, and an opaque cursor", () => {
  for (const limit of [1, hashEntityReadMaxLimit])
    expect(
      parseHashEntityReadInput({
        limit,
        cursor: "next",
        includeArchived: true,
        maxTokens: hashReadMaxMaxTokens,
      }),
    ).toEqual({
      limit,
      cursor: "next",
      includeArchived: true,
      maxTokens: hashReadMaxMaxTokens,
    });
  for (const limit of [0, hashEntityReadMaxLimit + 1, 2.5, "10"])
    expect(() => parseHashEntityReadInput({ limit })).toThrow(
      new RegExp(
        `limit.*1 to 1,000.*Omit it for ${hashEntityReadDefaultLimit}`,
        "u",
      ),
    );
  expect(() => parseHashEntityReadInput({ cursor: "" })).toThrow(
    /Invalid length/u,
  );
  expect(() => parseHashEntityReadInput({ cursor: ["a"] })).toThrow(
    /Invalid type/u,
  );
});

test("entity type reads accept base URLs, published versioned URLs, titles, allVersions, pagination and maxTokens", () => {
  const validWithAllVersions = {
    entityTypeIds: [
      "https://hash.ai/@h/types/entity-type/user/",
      "https://hash.ai/@h/types/entity-type/user/v/7",
    ],
    titles: ["User"],
    allVersions: true,
    limit: hashEntityTypeReadDefaultLimit,
    cursor: "https://hash.ai/@h/types/entity-type/user/v/7",
    maxTokens: hashReadDefaultMaxTokens,
  };
  expect(parseHashEntityTypeReadInput(validWithAllVersions)).toEqual(
    validWithAllVersions,
  );
  // Exact published versioned entityTypeIds also permit cursor without allVersions.
  expect(
    parseHashEntityTypeReadInput({
      entityTypeIds: ["https://hash.ai/@h/types/entity-type/user/v/7"],
      cursor: "https://hash.ai/@h/types/entity-type/user/v/7",
    }),
  ).toEqual({
    entityTypeIds: ["https://hash.ai/@h/types/entity-type/user/v/7"],
    cursor: "https://hash.ai/@h/types/entity-type/user/v/7",
  });
  // Latest-only type reads refuse cursor with H-1442 guidance.
  for (const invalidCursor of [
    { cursor: "https://hash.ai/@h/types/entity-type/user/v/7" },
    {
      titles: ["User"],
      cursor: "https://hash.ai/@h/types/entity-type/user/v/7",
    },
    {
      entityTypeIds: ["https://hash.ai/@h/types/entity-type/user/"],
      cursor: "https://hash.ai/@h/types/entity-type/user/v/7",
    },
  ]) {
    expect(() => parseHashEntityTypeReadInput(invalidCursor)).toThrow(
      /allVersions: true.*latest-version filtering/u,
    );
  }
  expect(hashEntityTypeSelectorKind("dept:ops/")).toBe("title");
  expect(
    hashEntityTypeSelectorKind("https://hash.ai/@h/types/entity-type/user/"),
  ).toBe("baseUrl");
  expect(
    hashEntityTypeSelectorKind("https://hash.ai/@h/types/entity-type/user/v/7"),
  ).toBe("versionedUrl");
  expect(
    hashIsPublishedVersionedUrl(
      "https://hash.ai/@h/types/entity-type/user/v/2-draft.lane.1",
    ),
  ).toBe(false);
  expect(
    hashPropertySlug(
      "https://hash.ai/@h/types/property-type/planned-delivery-time/",
    ),
  ).toBe("planned_delivery_time");
  for (const bad of [
    "User",
    "https://hash.ai/@h/types/entity-type/user/v/0",
    "https://hash.ai/@h/types/entity-type/user/v/2-draft.lane.1",
  ]) {
    expect(() =>
      parseHashEntityTypeReadInput({ entityTypeIds: [bad] }),
    ).toThrow(/base URL ending in \/.*published versioned URL.*titles/u);
  }
  for (const limit of [0, hashEntityReadMaxLimit + 1, 1.5])
    expect(() => parseHashEntityTypeReadInput({ limit })).toThrow(
      new RegExp(
        `limit.*1 to 1,000.*Omit it for ${hashEntityTypeReadDefaultLimit}`,
        "u",
      ),
    );
  const result = {
    entityTypes: [
      {
        entityTypeId: "https://hash.ai/@h/types/entity-type/user/v/7",
        title: "User",
        properties: [
          {
            baseUrl: "https://hash.ai/@h/types/property-type/name/",
            title: "Name",
            description: "Full display name.",
          },
        ],
        links: [],
      },
    ],
    cursor: "https://hash.ai/@h/types/entity-type/user/v/7",
  };
  expect(v.parse(hashEntityTypeReadResultSchema, result)).toEqual(result);
  expect(
    v.parse(hashEntityTypeReadResultSchema, {
      entityTypes: result.entityTypes,
      hasMore: true,
    }),
  ).toEqual({
    entityTypes: result.entityTypes,
    hasMore: true,
  });
});

test("an entity type read marks a type from outside the user's webs external, and only ever with true", () => {
  const type = {
    entityTypeId: "https://hash.ai/@h/types/entity-type/user/v/7",
    title: "User",
    properties: [],
    links: [],
  };
  const parsed = v.parse(hashEntityTypeReadResultSchema, {
    entityTypes: [type, { ...type, external: true }],
  });
  expect(parsed.entityTypes[0]).not.toHaveProperty("external");
  expect(parsed.entityTypes[1]).toEqual({ ...type, external: true });
  expect(
    v.safeParse(hashEntityTypeReadResultSchema, {
      entityTypes: [{ ...type, external: false }],
    }).success,
  ).toBe(false);
});

test.each([
  ["entity read", parseHashEntityReadInput],
  ["entity type read", parseHashEntityTypeReadInput],
  ["entity count", parseHashEntityCountInput],
] as const)(
  "a %s accepts maxTokens between min and max and rejects out-of-range values with defaults named",
  (_read, parse) => {
    for (const maxTokens of [hashReadMinMaxTokens, hashReadMaxMaxTokens])
      expect(parse({ maxTokens })).toEqual({ maxTokens });
    for (const maxTokens of [
      hashReadMinMaxTokens - 1,
      hashReadMaxMaxTokens + 1,
      10_000.5,
      "20000",
    ])
      expect(() => parse({ maxTokens })).toThrow(
        /maxTokens.*1,000 to 60,000.*Omit it for 20,000/u,
      );
  },
);

test("a web read takes no input", () => {
  expect(parseHashWebReadInput({})).toEqual({});
  expect(() => parseHashWebReadInput({ webIds: ["web"] })).toThrow(
    /Invalid key/u,
  );
});

test("an entity count takes entity types by title, base URL or published versioned URL, plus changeable defaults", () => {
  const typed = {
    entityTypes: [
      "Sales Order",
      "https://hash.ai/@acme/types/entity-type/sales-order/",
      "https://hash.ai/@acme/types/entity-type/sales-order/v/12",
    ],
    includeDrafts: true,
    includeArchived: true,
    maxGroups: hashEntityCountMaxGroups,
    maxExamples: hashEntityCountMaxExamples,
    maxJoinEntities: hashEntityCountMaxJoinEntities,
  };
  expect(parseHashEntityCountInput(typed)).toEqual(typed);
  expect(parseHashEntityCountInput({ maxExamples: 0 })).toEqual({
    maxExamples: 0,
  });
  expect(parseHashEntityCountInput({})).toEqual({});
  expect(() => parseHashEntityCountInput({ entityTypes: [] })).toThrow(
    /omit it instead/u,
  );
  expect(() => parseHashEntityCountInput({ entityTypes: [""] })).toThrow(
    /non-empty/u,
  );
  expect(() => parseHashEntityCountInput({ traversalDepth: 0 })).toThrow(
    /Invalid key/u,
  );
  for (const maxGroups of [0, hashEntityCountMaxGroups + 1, 2.5])
    expect(() => parseHashEntityCountInput({ maxGroups })).toThrow(
      new RegExp(
        `maxGroups.*1 to ${hashEntityCountMaxGroups}.*Omit it for ${hashEntityCountDefaultGroups}`,
        "u",
      ),
    );
  for (const maxExamples of [-1, hashEntityCountMaxExamples + 1, 1.5])
    expect(() => parseHashEntityCountInput({ maxExamples })).toThrow(
      new RegExp(
        `maxExamples.*0 to ${hashEntityCountMaxExamples}.*Omit it for ${hashEntityCountDefaultExamples}`,
        "u",
      ),
    );
  for (const maxJoinEntities of [0, hashEntityCountMaxJoinEntities + 1, 1.5])
    expect(() => parseHashEntityCountInput({ maxJoinEntities })).toThrow(
      new RegExp(
        `maxJoinEntities.*1 to ${hashEntityCountMaxJoinEntities.toLocaleString("en-US")}.*Omit it for ${hashEntityCountDefaultJoinEntities.toLocaleString("en-US")}`,
        "u",
      ),
    );
});

test.each([
  "https://hash.ai/@acme/types/entity-type/sales-order/v/0",
  "https://hash.ai/@acme/types/entity-type/sales-order/v/2-draft.lane.5",
  "http://localhost:3000/@acme/types/entity-type/sales-order",
])(
  "an entity count refuses the invalid or draft type URL %s, telling the model what to give instead",
  (entityType) => {
    expect(() =>
      parseHashEntityCountInput({ entityTypes: [entityType] }),
    ).toThrow(/base URL ending in \/.*published versioned URL/u);
  },
);

const orderNumber =
  "https://hash.ai/@h/types/property-type/sales-order-number/";
const propertySelectorMessage =
  "A property is named by its base URL, ending in /, as in https://hash.ai/@h/types/property-type/name/, or by its versioned propertyTypeId, as in …/property-type/name/v/1: copy one from an entity read's properties legend or an entity type read. A short name such as name holds within one read only, so it isn't accepted.";

test.each([
  ["entity read", parseHashEntityReadInput],
  ["entity count", parseHashEntityCountInput],
] as const)(
  "an %s matches property values by base URL, published versioned URL or draft versioned URL, with a string, number or boolean",
  (_read, parse) => {
    const propertyEquals = [
      { property: orderNumber, value: "1000000283" },
      { property: `${orderNumber}v/2`, value: 283 },
      { property: `${orderNumber}v/2-draft.lane123.5`, value: "draft-ok" },
      {
        property: "http://localhost:3000/@a/types/property-type/paid/",
        value: false,
      },
    ];
    expect(parse({ propertyEquals })).toEqual({ propertyEquals });
    expect(() => parse({ propertyEquals: [] })).toThrow(/omit it instead/u);
    for (const value of [null, ["1"], { amount: 1 }])
      expect(() =>
        parse({ propertyEquals: [{ property: orderNumber, value }] }),
      ).toThrow(
        "value is the property's value to match exactly: a string, number or boolean, in the type the read showed it (a quoted value is a string, a bare one a number).",
      );
    expect(() =>
      parse({
        propertyEquals: [{ property: orderNumber, value: "1", extra: true }],
      }),
    ).toThrow(/Invalid key/u);
  },
);

test.each([
  "sales_order_number",
  "Sales Order Number",
  "https://hash.ai/@h/types/property-type/sales-order-number",
  "https://hash.ai/@h/types/property-type/sales-order-number/v/0",
  "https://hash.ai/@h/types/property-type/sales-order-number/v/0-draft.lane.1",
  "",
])(
  "a property named %j, neither a base URL nor a versioned id, is refused with what to give instead",
  (property) => {
    expect(() =>
      parseHashEntityReadInput({ propertyEquals: [{ property, value: "1" }] }),
    ).toThrow(propertySelectorMessage);
    expect(() =>
      parseHashEntityCountInput({ propertyEquals: [{ property, value: "1" }] }),
    ).toThrow(propertySelectorMessage);
    expect(() => parseHashEntityReadInput({ properties: [property] })).toThrow(
      propertySelectorMessage,
    );
  },
);

test("an entity read chooses properties to show by base URL or versioned propertyTypeId; a count shows none", () => {
  const properties = [
    orderNumber,
    `${orderNumber}v/1`,
    `${orderNumber}v/2-draft.lane.3`,
  ];
  expect(parseHashEntityReadInput({ properties })).toEqual({ properties });
  expect(() => parseHashEntityReadInput({ properties: [] })).toThrow(
    /omit it instead/u,
  );
  expect(() => parseHashEntityCountInput({ properties })).toThrow(
    /Invalid key/u,
  );
});

test("a published or draft versioned propertyTypeId reduces to its base URL; a base URL is its own", () => {
  expect(hashPropertyBaseUrl(`${orderNumber}v/12`)).toBe(orderNumber);
  expect(hashPropertyBaseUrl(`${orderNumber}v/2-draft.lane.5`)).toBe(
    orderNumber,
  );
  expect(hashPropertyBaseUrl(orderNumber)).toBe(orderNumber);
});

const hasLineItem = {
  linkType: "Has Line Item",
  direction: "outgoing",
} as const;
const fulfilledBy = { linkType: "Fulfills", direction: "incoming" } as const;
const hasCustomer = {
  linkType: "Has Customer",
  direction: "outgoing",
} as const;

test("a count by links supports arbitrary-length where paths, multiple where conditions, multi-hop groupBy, base-URL linkTypes, and optional entityTypes", () => {
  const multiCondition = {
    entityTypes: ["Sales Order"],
    where: [
      { path: [hasLineItem], exists: true },
      { path: [hasLineItem, fulfilledBy, hasCustomer], exists: false },
    ],
    groupBy: {
      path: [
        {
          linkType: "https://hash.ai/@acme/types/entity-type/has-line-item/",
          direction: "outgoing" as const,
        },
        hasCustomer,
      ],
    },
  };
  expect(parseHashEntityCountInput(multiCondition)).toEqual(multiCondition);
  expect(hashEntityCountWhereConditions(multiCondition.where)).toEqual(
    multiCondition.where,
  );
  expect(hashEntityCountGroupByPath(multiCondition.groupBy)).toEqual(
    multiCondition.groupBy.path,
  );

  const singleWhereAndStep = {
    where: { path: [hasCustomer], exists: true },
    groupBy: hasCustomer,
  };
  expect(parseHashEntityCountInput(singleWhereAndStep)).toEqual(
    singleWhereAndStep,
  );
  expect(hashEntityCountWhereConditions(singleWhereAndStep.where)).toEqual([
    singleWhereAndStep.where,
  ]);
  expect(hashEntityCountGroupByPath(singleWhereAndStep.groupBy)).toEqual([
    hasCustomer,
  ]);
});

test("a count by links refuses empty where/groupBy paths or lists", () => {
  expect(() =>
    parseHashEntityCountInput({
      where: { path: [], exists: true },
    }),
  ).toThrow(/at least one link step/u);
  expect(() =>
    parseHashEntityCountInput({
      where: [],
    }),
  ).toThrow(/omit it instead/u);
  expect(() =>
    parseHashEntityCountInput({
      groupBy: { path: [] },
    }),
  ).toThrow(/at least one link step/u);
});

test("a count by links caps where conditions and path steps, with actionable errors", () => {
  const step = (index: number) => ({
    linkType: `Link ${index}`,
    direction: "outgoing" as const,
  });
  const longestPath = Array.from(
    { length: hashEntityCountMaxPathSteps },
    (_, index) => step(index),
  );
  const mostConditions = Array.from(
    { length: hashEntityCountMaxWhereConditions },
    (_, index) => ({ path: [step(index)], exists: true }),
  );
  const atCaps = {
    where: mostConditions,
    groupBy: { path: longestPath },
  };
  expect(parseHashEntityCountInput(atCaps)).toEqual(atCaps);
  expect(
    parseHashEntityCountInput({ where: { path: longestPath, exists: false } }),
  ).toEqual({ where: { path: longestPath, exists: false } });

  const tooLongPath = [...longestPath, step(hashEntityCountMaxPathSteps)];
  expect(() =>
    parseHashEntityCountInput({ where: { path: tooLongPath, exists: true } }),
  ).toThrow(
    new RegExp(`at most ${hashEntityCountMaxPathSteps} link steps`, "u"),
  );
  expect(() =>
    parseHashEntityCountInput({ groupBy: { path: tooLongPath } }),
  ).toThrow(
    new RegExp(`at most ${hashEntityCountMaxPathSteps} link steps`, "u"),
  );
  expect(() =>
    parseHashEntityCountInput({
      where: [...mostConditions, { path: [step(99)], exists: false }],
    }),
  ).toThrow(
    new RegExp(`at most ${hashEntityCountMaxWhereConditions} conditions`, "u"),
  );
});

test("a count by links refuses an unknown direction or draft link type URL", () => {
  expect(() =>
    parseHashEntityCountInput({
      groupBy: { linkType: "Has Customer", direction: "both" },
    }),
  ).toThrow(/Invalid/u);
  expect(() =>
    parseHashEntityCountInput({
      groupBy: {
        linkType:
          "https://hash.ai/@acme/types/entity-type/has-customer/v/2-draft.lane.1",
        direction: "outgoing",
      },
    }),
  ).toThrow(/base URL ending in \/.*published versioned URL/u);
  expect(() =>
    parseHashEntityCountInput({
      groupBy: { ...hasCustomer, depth: 1 },
    }),
  ).toThrow(/Invalid/u);
});

test("a count by links settles as counted, sized, refused or incomplete, without webScope on refused/incomplete", () => {
  const reads = [
    { role: "counted", entityTypes: ["Sales Order"], entities: 3 },
    {
      role: "link",
      entityTypes: ["Has Customer"],
      entities: 4,
      limitedToCountedTypes: true,
    },
  ];
  const counted = {
    outcome: "counted",
    webScope: "default",
    ofType: 3,
    count: 2,
    groups: [
      {
        kind: "entity",
        entity: { entityId: "w~c1", label: "Acme", external: true },
        count: 2,
      },
      { kind: "unread", entity: { entityId: "w~c2" }, count: 1 },
      { kind: "none", count: 1 },
    ],
    otherGroups: { groups: 2, count: 2 },
    examples: [{ entityId: "w~o1" }],
    reads,
    requests: 4,
  };
  expect(v.parse(hashEntityCountJoinResultSchema, counted)).toEqual(counted);
  // A group is one of three kinds: an unread group names its entity, and a
  // group of no kind, or a link read that doesn't say whether it was limited
  // to the counted types, is not a result.
  for (const group of [
    { kind: "unread", count: 1 },
    { entity: { entityId: "w~c1" }, count: 1 },
    { count: 1 },
  ]) {
    expect(
      v.safeParse(hashEntityCountJoinResultSchema, {
        ...counted,
        groups: [group],
      }).success,
    ).toBe(false);
  }
  expect(
    v.safeParse(hashEntityCountJoinResultSchema, {
      ...counted,
      reads: [{ role: "link", entityTypes: ["Has Customer"], entities: 4 }],
    }).success,
  ).toBe(false);
  // A count settled from sizes alone names the step whose links it lacked,
  // and reports what it sized, not what it read.
  const sized = {
    outcome: "sized",
    webScope: "default",
    count: 0,
    stepWithoutLinks: { linkType: "Has Customer", direction: "outgoing" },
    sized: reads,
    requests: 2,
  };
  expect(v.parse(hashEntityCountJoinResultSchema, sized)).toEqual(sized);
  // The counted size is the first sized read's, and isn't restated.
  expect(
    v.parse(hashEntityCountJoinResultSchema, { ...sized, ofType: 3 }),
  ).not.toHaveProperty("ofType");
  const { stepWithoutLinks: _step, ...sizedWithoutStep } = sized;
  for (const malformed of [
    sizedWithoutStep,
    {
      ...sized,
      stepWithoutLinks: { linkType: "Has Customer", direction: "sideways" },
    },
    { ...sized, count: 1 },
    // The counted size comes first.
    { ...sized, sized: [...reads].reverse() },
    { ...sized, sized: [] },
    // A link read reads exactly one link type.
    {
      ...sized,
      sized: [
        reads[0],
        { ...reads[1], entityTypes: ["Has Customer", "Has Supplier"] },
      ],
    },
    { ...sized, sized: [reads[0], { ...reads[1], entityTypes: [] }] },
  ]) {
    expect(
      v.safeParse(hashEntityCountJoinResultSchema, malformed).success,
    ).toBe(false);
  }
  const refused = {
    outcome: "refused",
    reads,
    requests: 2,
  };
  expect(v.parse(hashEntityCountJoinResultSchema, refused)).toEqual(refused);
  const incomplete = {
    outcome: "incomplete",
    reason: "Reading Has Customer links failed on page 2.",
    reads,
    requests: 3,
  };
  expect(v.parse(hashEntityCountJoinResultSchema, incomplete)).toEqual(
    incomplete,
  );
  // A plain count is not a count by links, and the other way round.
  const plain = { count: 1, webScope: "default", entityTypes: [], webs: [] };
  expect(v.safeParse(hashEntityCountJoinResultSchema, plain).success).toBe(
    false,
  );
  expect(v.safeParse(hashEntityCountResultSchema, counted).success).toBe(false);
});

test("a count over the transport limit is a refusal with its payload size", () => {
  const oversized = { refused: true, payloadBytes: 13_400_000 };
  expect(v.parse(hashReadOversizedSchema, oversized)).toEqual(oversized);
  expect(v.safeParse(hashReadOversizedSchema, { refused: true }).success).toBe(
    false,
  );
});

test("browser oversized entity-read and type-read refusal schemas validate payload metadata", () => {
  const oversized = {
    refused: true as const,
    payloadBytes: 14_000_000,
    matched: 100,
    linked: 420,
  };
  expect(v.parse(hashEntityReadOversizedSchema, oversized)).toEqual(oversized);

  const oversizedTypes = {
    refused: true as const,
    payloadBytes: 13_500_000,
    types: 950,
  };
  expect(v.parse(hashEntityTypeReadOversizedSchema, oversizedTypes)).toEqual(
    oversizedTypes,
  );
  expect(hashReadLabelPreviewLength).toBe(200);
});

/** The description an optional input field carries. */
const descriptionOf = (field: v.GenericSchema) =>
  v.getDescription(
    "wrapped" in field ? (field.wrapped as v.GenericSchema) : field,
  ) ?? "";

test("includeDrafts says a named draft keeps every draft link at the entity it belongs to, whichever draft the link is", () => {
  expect(
    descriptionOf(hashEntityReadInputSchema.entries.includeDrafts),
  ).toContain(
    "every reached draft link that has the entity that draft belongs to at either end, whichever draft the link itself is",
  );
});

test("a count's where says a link reaches an archived far end", () => {
  expect(descriptionOf(hashEntityCountInputSchema.entries.where)).toContain(
    "A link reaches its other end even when that entity is archived (includeArchived doesn't apply to it)",
  );
});

test("the entity cursor is refused only when the read would match a different set, and a restated read is accepted", () => {
  const cursor = descriptionOf(hashEntityReadInputSchema.entries.cursor);
  expect(cursor).toContain(
    "refused with an error when the read would match a different set of entities",
  );
  expect(cursor).toContain(
    "for a read without webIds or entityIds, a change in the user's webs",
  );
  expect(cursor).toContain(
    "The same read restated (lists reordered or repeated, a default spelled out) is accepted.",
  );
});

test("type-read paging text says allVersions returns every version and which fields may change between pages", () => {
  const { entries } = hashEntityTypeReadInputSchema;
  expect(descriptionOf(entries.allVersions)).toContain(
    "so the same type appears once per version",
  );
  expect(descriptionOf(entries.allVersions)).toContain(
    "to keep latest versions only, raise limit up to 1,000 or narrow by titles, entityTypeIds or webIds instead",
  );
  expect(descriptionOf(entries.cursor)).toContain(
    "Only limit and maxTokens may change between pages: a cursor carried to a read with any other field changed is refused with an error.",
  );
  expect(descriptionOf(hashEntityReadInputSchema.entries.cursor)).toContain(
    "Only limit, properties, fullValuesFor, traversalDepth and maxTokens may change between pages.",
  );
  expect(() =>
    parseHashEntityTypeReadInput({
      cursor: "https://hash.ai/@h/types/entity-type/user/v/7",
    }),
  ).toThrow(
    "To keep latest versions only, raise limit up to 1,000 or narrow by titles, entityTypeIds or webIds instead; allVersions: true returns every version of each type, so the same type appears once per version.",
  );
});

test("a type read is latest-only unless it reads all versions or names only exact versions, and only a read that isn't takes a cursor", () => {
  const base = "https://hash.ai/@h/types/entity-type/user/";
  const versioned = `${base}v/7`;
  for (const [input, latestOnly] of [
    [{}, true],
    [{ entityTypeIds: [base] }, true],
    [{ entityTypeIds: [base, versioned] }, true],
    [{ entityTypeIds: [versioned] }, false],
    [{ allVersions: true }, false],
    [{ entityTypeIds: [base], allVersions: true }, false],
  ] as const) {
    expect(hashEntityTypeReadLatestOnly(input)).toBe(latestOnly);
    expect(
      v.safeParse(hashEntityTypeReadInputSchema, { ...input, cursor: "c_1" })
        .success,
    ).toBe(!latestOnly);
  }
});

test("a list of fields reads as one phrase", () => {
  expect(hashReadFieldList([], "and")).toBe("");
  expect(hashReadFieldList(["limit"], "or")).toBe("limit");
  expect(hashReadFieldList(["limit", "maxTokens"], "or")).toBe(
    "limit or maxTokens",
  );
  expect(hashReadFieldList(["a", "b", "c"], "and")).toBe("a, b and c");
});
