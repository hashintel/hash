import { readFileSync } from "node:fs";

import { expect, test, vi } from "vitest";

import {
  createHashEntityCountTool,
  type HashWebReadUser,
  type QueryEntitySubgraph,
  type SummarizeEntities,
} from "./brunch-hash-graph-reads";

import type {
  QueryEntitySubgraphQuery,
  SummarizeEntitiesQuery,
} from "../../../../../../graphql/api-types.gen";
import type { QueryTemporalAxes } from "@blockprotocol/graph";
import type { Timestamp } from "@blockprotocol/type-system";
import type { PetrinautAiAutomaticToolExecuteParams } from "@hashintel/brunch-agent/ui";

/**
 * The requests Brunch's count by links sends when it limits a link read to
 * the counted type at the link's starting end, and when it must not.
 *
 * The backend integration test
 * `tests/hash-backend-integration/src/tests/graph/knowledge/primitive/entity-count-endpoint-anchor.test.ts`
 * replays these exact requests against a real graph, with the placeholders
 * below bound to the web and types it creates, so that it judges the requests
 * this tool sends rather than a copy of them. Both tests read the fixture
 * from `@local/hash-isomorphic-utils`, which both packages depend on, so CI's
 * pruned checkout of either keeps it. This test pins it: a change to the
 * requests this tool sends fails here until the fixture is updated, and the
 * graph test then judges the new requests.
 */
const fixturePath = new URL(
  "../../../../../../../../../libs/@local/hash-isomorphic-utils/tests/fixtures/entity-count-endpoint-anchor.requests.json",
  import.meta.url,
);

/** Placeholders the graph test binds to the web and types it creates. */
const placeholders = {
  webId: "00000000-0000-4000-8000-0000000000a1",
  sourceType: "https://hash.ai/@anchor-fixture/types/entity-type/source/v/1",
  stepLinkType:
    "https://hash.ai/@anchor-fixture/types/entity-type/step-link/v/1",
  repeatedLinkType:
    "https://hash.ai/@anchor-fixture/types/entity-type/repeated-link/v/1",
};

/** The snapshot the graph's `limit: 0` probe resolves; the fixture names it. */
const resolvedTemporalAxesMarker = "$resolvedTemporalAxes";
const resolvedTimestamp = "2026-10-26T12:00:00Z" as Timestamp;
const resolvedTemporalAxes: QueryTemporalAxes = {
  variable: {
    axis: "decisionTime",
    interval: {
      start: { kind: "inclusive", limit: resolvedTimestamp },
      end: { kind: "inclusive", limit: resolvedTimestamp },
    },
  },
  pinned: { axis: "transactionTime", timestamp: resolvedTimestamp },
};

const reader: HashWebReadUser = {
  accountId: placeholders.webId as HashWebReadUser["accountId"],
  memberOf: [],
};

/**
 * Counts of sources that reach something over the step link at step 0, out
 * of the source and into it (the link read may be limited to sources at its
 * left and right end respectively), and over the repeated link twice (it may
 * not: the second hop starts at whatever the first reached).
 */
const counts = {
  stepZero: {
    entityTypes: [placeholders.sourceType],
    webIds: [placeholders.webId],
    includeDrafts: true,
    where: {
      path: [{ linkType: placeholders.stepLinkType, direction: "outgoing" }],
      exists: true,
    },
  },
  incomingStepZero: {
    entityTypes: [placeholders.sourceType],
    webIds: [placeholders.webId],
    includeDrafts: true,
    where: {
      path: [{ linkType: placeholders.stepLinkType, direction: "incoming" }],
      exists: true,
    },
  },
  repeatedHop: {
    entityTypes: [placeholders.sourceType],
    webIds: [placeholders.webId],
    includeDrafts: true,
    where: {
      path: [
        { linkType: placeholders.repeatedLinkType, direction: "outgoing" },
        { linkType: placeholders.repeatedLinkType, direction: "outgoing" },
      ],
      exists: true,
    },
  },
} as const;

/** An empty page, at the resolved snapshot. */
const emptyPage = (initial: unknown) =>
  ({
    queryEntitySubgraph: {
      closedMultiEntityTypes: {},
      definitions: { dataTypes: {}, entityTypes: {}, propertyTypes: {} },
      subgraph: {
        roots: [],
        vertices: {},
        edges: {},
        temporalAxes: { initial, resolved: resolvedTemporalAxes },
      },
    },
  }) as unknown as QueryEntitySubgraphQuery;

/** The same values in a fixed order, whatever order they were sent in. */
const unordered = (values: readonly unknown[]) =>
  values.map((value) => JSON.stringify(value)).sort();

/**
 * The `queryEntitySubgraph` requests the count tool sends: the snapshot probe
 * it awaits first, then the reads it runs concurrently, in a fixed order, with
 * each use of the probed snapshot named by the marker. Every size reports one
 * match, so the tool reads every page; every page is empty, so it looks up no
 * labels. Each `summarizeEntities` size must select what a page request does,
 * so the fixture keeps the page requests only.
 */
const recordedRequests = async (input: unknown) => {
  const pages: unknown[] = [];
  const sizeFilters: unknown[] = [];
  const summarize = vi.fn<SummarizeEntities>((request) => {
    expect(request.temporalAxes).toBe(resolvedTemporalAxes);
    sizeFilters.push(request.filter);
    return Promise.resolve({
      summarizeEntities: { count: 1 },
    } as SummarizeEntitiesQuery);
  });
  const query = vi.fn<QueryEntitySubgraph>((request) => {
    pages.push(
      request.temporalAxes === resolvedTemporalAxes
        ? { ...request, temporalAxes: resolvedTemporalAxesMarker }
        : request,
    );
    return Promise.resolve(emptyPage(request.temporalAxes));
  });
  const output = await createHashEntityCountTool(
    summarize,
    () => reader,
    query,
  ).execute({
    input,
    toolCallId: "count",
    signal: new AbortController().signal,
  } as PetrinautAiAutomaticToolExecuteParams);
  expect(output).toMatchObject({ outcome: "counted", count: 0 });
  const [probe, ...reads] = pages as { filter: unknown }[];
  expect(unordered(sizeFilters)).toEqual(
    unordered(reads.map(({ filter }) => filter)),
  );
  return {
    // JSON, as the fixture holds it: `undefined` members drop out.
    requests: [
      probe,
      ...unordered(reads).map((read) => JSON.parse(read)),
    ] as unknown[],
    pageFilters: reads.map(({ filter }) => filter),
    sizeFilters,
  };
};

/** The link endpoints a filter matches on: its endpoint anchors' sides. */
const anchoredEndpoints = (filter: unknown) =>
  [
    ...new Set(
      [
        ...JSON.stringify(filter).matchAll(
          /"path":\["(leftEntity|rightEntity)"/g,
        ),
      ].map((match) => match[1]),
    ),
  ].sort();

/** The one filter among `filters` that selects entities of `typeId`. */
const filterOf = (filters: readonly unknown[], typeId: string) => {
  const matching = filters.filter((filter) =>
    JSON.stringify((filter as { all: unknown[] }).all[0]).includes(
      `{"path":["type","versionedUrl"]},{"parameter":"${typeId}"}`,
    ),
  );
  expect(matching).toHaveLength(1);
  return matching[0];
};

test("anchors a step-0 link read at the end it starts from, in its size and its pages alike", async () => {
  const endpoints = {
    stepZero: "leftEntity",
    incomingStepZero: "rightEntity",
  } as const;
  for (const [countName, endpoint] of Object.entries(endpoints)) {
    const { pageFilters, sizeFilters } = await recordedRequests(
      counts[countName as keyof typeof endpoints],
    );
    for (const filters of [pageFilters, sizeFilters]) {
      expect(
        anchoredEndpoints(filterOf(filters, placeholders.stepLinkType)),
        countName,
      ).toEqual([endpoint]);
      expect(
        anchoredEndpoints(filterOf(filters, placeholders.sourceType)),
        countName,
      ).toEqual([]);
    }
  }

  // The repeated link is read unanchored: its second hop starts elsewhere.
  const { pageFilters, sizeFilters } = await recordedRequests(
    counts.repeatedHop,
  );
  for (const filters of [pageFilters, sizeFilters]) {
    expect(
      anchoredEndpoints(filterOf(filters, placeholders.repeatedLinkType)),
    ).toEqual([]);
  }
});

test("the count tool still sends the requests the graph comparison replays", async () => {
  const captured = {
    placeholders,
    resolvedTemporalAxesMarker,
    counts: {
      stepZero: (await recordedRequests(counts.stepZero)).requests,
      incomingStepZero: (await recordedRequests(counts.incomingStepZero))
        .requests,
      repeatedHop: (await recordedRequests(counts.repeatedHop)).requests,
    },
  };
  expect(JSON.parse(JSON.stringify(captured))).toEqual(
    JSON.parse(readFileSync(fixturePath, "utf8")) as unknown,
  );
});
