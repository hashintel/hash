/**
 * An independent witness for the count by links: a small symbolic world of
 * base nodes and reified, typed links, each row keeping its base apart from its
 * edition, and an expected count computed from it by enumerating literal walks.
 *
 * The witness shares nothing with the join but its input and output types: it
 * never calls the join's planning, deduplication, indexing or grouping, nor
 * `hashBaseEntityId`. Production ids are built from symbols here and mapped
 * back through the table that built them.
 *
 * Limits: rows are those already delivered to the join. The fake graph pages
 * prefiltered rows, so it says nothing about how HASH matches selectors,
 * anchors endpoints or authorizes webs, and link endpoints always name live
 * ids. Refusal, incomplete and cancellation are covered in `join-count.test.ts`.
 */
import { describe, expect, test } from "vitest";

import {
  type HashJoinEntity,
  type HashJoinGraph,
  hashEntityJoinCount,
  runHashEntityJoinCount,
} from "./join-count";

import type { HashEntityCountInput, HashEntityCountStep } from "./graph-reads";

type Direction = HashEntityCountStep["direction"];
type Step = { readonly linkType: "A" | "B"; readonly direction: Direction };

/** A node edition: `matches` is whether the counted selector matches it. */
type NodeRow = {
  readonly base: string;
  readonly draft?: string;
  readonly label: string;
  readonly counted: boolean;
};

/** A link edition: from `from` to `to`, both node bases. */
type LinkRow = {
  readonly base: string;
  readonly draft?: string;
  readonly linkType: "A" | "B";
  readonly from: string;
  readonly to: string;
};

type World = {
  readonly name: string;
  /** Every node edition visible to the user, in delivery order. */
  readonly nodes: readonly NodeRow[];
  /** Every link edition, in delivery order. */
  readonly links: readonly LinkRow[];
};

const idOf = (base: string, draft?: string) =>
  draft === undefined ? `w~${base}` : `w~${base}~${draft}`;

/** Least matching draft, else the live edition: compares only symbols. */
const representative = <Row extends { readonly draft?: string }>(
  editions: readonly Row[],
): Row => {
  let chosen: Row | undefined;
  for (const edition of editions) {
    if (chosen === undefined) {
      chosen = edition;
    } else if (
      edition.draft !== undefined &&
      (chosen.draft === undefined || edition.draft < chosen.draft)
    ) {
      chosen = edition;
    }
  }
  if (chosen === undefined) {
    throw new Error("A base with no editions has no representative.");
  }
  return chosen;
};

const byBase = <Row extends { readonly base: string }>(
  rows: readonly Row[],
) => {
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    groups.set(row.base, [...(groups.get(row.base) ?? []), row]);
  }
  return groups;
};

type Query = {
  readonly where: readonly {
    readonly path: readonly Step[];
    readonly exists: boolean;
  }[];
  readonly groupBy?: readonly Step[];
  readonly maxExamples: number;
};

type Expected = {
  readonly ofType: number;
  readonly count: number;
  readonly examples: readonly string[];
  /** Base (or `(none)`) to count, sorted by key. */
  readonly groups?: Readonly<Record<string, number>>;
};

const none = "(none)";

/**
 * The expected count: each counted base once as its representative, every
 * literal forward walk enumerated hop by hop (incoming walks a link backwards),
 * where conditions ANDed on whether any walk ends, and each qualifying base
 * counted once under every distinct final base, or once under `(none)`.
 */
const witness = (world: World, query: Query): Expected => {
  const counted = world.nodes.filter((row) => row.counted);
  const sources = [...byBase(counted).values()].map(representative);
  const edges = [...byBase(world.links).values()].map(representative);
  const terminals = (start: string, path: readonly Step[]) => {
    const ends = new Set<string>();
    const walk = (at: string, hop: number) => {
      const step = path[hop];
      if (step === undefined) {
        ends.add(at);
        return;
      }
      for (const edge of edges) {
        if (edge.linkType !== step.linkType) {
          continue;
        }
        const [tail, head] =
          step.direction === "outgoing"
            ? [edge.from, edge.to]
            : [edge.to, edge.from];
        if (tail === at) {
          walk(head, hop + 1);
        }
      }
    };
    walk(start, 0);
    return ends;
  };
  const qualifying = sources.filter((source) =>
    query.where.every(
      ({ path, exists }) => terminals(source.base, path).size > 0 === exists,
    ),
  );
  let groups: Record<string, number> | undefined;
  if (query.groupBy !== undefined) {
    const tally = new Map<string, number>();
    for (const source of qualifying) {
      const ends = terminals(source.base, query.groupBy);
      for (const key of ends.size === 0 ? [none] : ends) {
        tally.set(key, (tally.get(key) ?? 0) + 1);
      }
    }
    groups = Object.fromEntries(
      [...tally].sort(([a], [b]) => (a < b ? -1 : 1)),
    );
  }
  return {
    ofType: sources.length,
    count: qualifying.length,
    examples: qualifying
      .slice(0, query.maxExamples)
      .map(({ base, draft }) => idOf(base, draft)),
    ...(groups === undefined ? {} : { groups }),
  };
};

/** The rows delivered to the join, and how to name a production id's base. */
const deliver = (world: World) => {
  const baseOfId = new Map<string, string>();
  const toEntity = (row: NodeRow | LinkRow, label?: string): HashJoinEntity => {
    const entityId = idOf(row.base, row.draft);
    baseOfId.set(entityId, row.base);
    return {
      entityId,
      ...(label === undefined ? {} : { label }),
      ...("linkType" in row
        ? {
            linkData: {
              leftEntityId: idOf(row.from),
              rightEntityId: idOf(row.to),
            },
          }
        : {}),
    };
  };
  for (const row of world.nodes) {
    toEntity(row);
  }
  for (const base of [
    "m1",
    "m2",
    "m3",
    "t",
    "u",
    "s1",
    "s2",
    "s3",
    "s4",
    "s5",
  ]) {
    baseOfId.set(idOf(base), base);
  }
  const counted = world.nodes
    .filter((row) => row.counted)
    .map((row) => toEntity(row, row.label));
  const linksByType = new Map<string, HashJoinEntity[]>([
    ["A", []],
    ["B", []],
  ]);
  for (const row of world.links) {
    linksByType.get(row.linkType)?.push(toEntity(row));
  }
  const baseOf = (entityId: string) => {
    const base = baseOfId.get(entityId);
    if (base === undefined) {
      throw new Error(`The world built no id ${entityId}.`);
    }
    return base;
  };
  return { counted, linksByType, baseOf, toEntity };
};

const toInput = (query: Query): HashEntityCountInput => ({
  entityTypes: ["Source"],
  includeDrafts: true,
  ...(query.where.length === 0
    ? {}
    : {
        where: query.where.map(({ path, exists }) => ({
          path: [...path],
          exists,
        })),
      }),
  ...(query.groupBy === undefined
    ? {}
    : { groupBy: { path: [...query.groupBy] } }),
  maxExamples: query.maxExamples,
});

/**
 * A world with, on links A then B from the sources: a diamond s1→m1,m2→t; a
 * hub m1 shared by s1, s2, s3; parallel s2→m1 links (when `parallel`); a dead
 * branch s3→m3 beside a surviving s3→m1; cycles m1→s2 and t→s1 and a self link
 * m1→m1; an unread terminal u; an empty source s5; and a link a8 whose draft
 * (when `linkDraft`) moves it from s4→m2 to s4→u. Node drafts: s1 has a
 * nonmatching draft; s3 matches live and as d2 and d3 but not as d1 (when
 * `nodeDrafts`); s4 matches only as its draft.
 */
const makeWorld = ({
  parallel,
  linkDraft,
  nodeDrafts,
  reversed,
}: {
  parallel: boolean;
  linkDraft: boolean;
  nodeDrafts: boolean;
  reversed: boolean;
}): World => {
  const sourceRows: NodeRow[][] = [
    [
      { base: "s1", label: "S1", counted: true },
      { base: "s1", draft: "d9", label: "S1 unmatched draft", counted: false },
    ],
    [{ base: "s2", label: "S2", counted: true }],
    [
      { base: "s3", label: "S3", counted: true },
      ...(nodeDrafts
        ? [
            { base: "s3", draft: "d3", label: "S3 d3", counted: true },
            {
              base: "s3",
              draft: "d1",
              label: "S3 d1 unmatched",
              counted: false,
            },
            { base: "s3", draft: "d2", label: "S3 d2", counted: true },
          ]
        : []),
    ],
    [
      { base: "s4", label: "S4 unmatched live", counted: false },
      { base: "s4", draft: "d1", label: "S4 d1", counted: true },
    ],
    [{ base: "s5", label: "S5", counted: true }],
  ];
  const nodes: NodeRow[] = [
    ...(reversed ? sourceRows.toReversed() : sourceRows).flat(),
    { base: "m1", label: "M1", counted: false },
    { base: "m2", label: "M2", counted: false },
    { base: "m2", draft: "d1", label: "M2 draft", counted: false },
    { base: "m3", label: "M3", counted: false },
    { base: "t", label: "T", counted: false },
  ];
  const a = (
    base: string,
    from: string,
    to: string,
    draft?: string,
  ): LinkRow => ({
    base,
    linkType: "A",
    from,
    to,
    ...(draft === undefined ? {} : { draft }),
  });
  const b = (base: string, from: string, to: string): LinkRow => ({
    base,
    linkType: "B",
    from,
    to,
  });
  const links: LinkRow[] = [
    a("a1", "s1", "m1"),
    a("a2", "s1", "m2"),
    a("a3", "s2", "m1"),
    ...(parallel ? [a("a4", "s2", "m1")] : []),
    a("a5", "s3", "m3"),
    a("a6", "s3", "m1"),
    a("a7", "m1", "s2"),
    ...(linkDraft ? [a("a8", "s4", "u", "d1")] : []),
    a("a8", "s4", "m2"),
    b("b1", "m1", "t"),
    b("b2", "m2", "t"),
    b("b3", "m2", "u"),
    b("b4", "t", "s1"),
    b("b5", "m1", "m1"),
  ];
  return {
    name: JSON.stringify({ parallel, linkDraft, nodeDrafts, reversed }),
    nodes,
    links,
  };
};

const worlds = [false, true].flatMap((parallel) =>
  [false, true].flatMap((linkDraft) =>
    [false, true].flatMap((nodeDrafts) =>
      [false, true].map((reversed) =>
        makeWorld({ parallel, linkDraft, nodeDrafts, reversed }),
      ),
    ),
  ),
);

const steps: readonly Step[] = [
  { linkType: "A", direction: "outgoing" },
  { linkType: "A", direction: "incoming" },
  { linkType: "B", direction: "outgoing" },
  { linkType: "B", direction: "incoming" },
];
const pathsOf = (length: number): Step[][] =>
  length === 0
    ? [[]]
    : pathsOf(length - 1).flatMap((path) =>
        steps.map((step) => [...path, step]),
      );
const [aOut, aIn, bOut, bIn] = steps as [Step, Step, Step, Step];
const shortPaths = [...pathsOf(1), ...pathsOf(2)];
const longPaths = [
  [aOut, bOut, bOut],
  [aOut, bOut, bIn],
  [aOut, aIn, aOut],
  [aOut, bOut, aIn],
];

const wheres: Query["where"][] = [
  [],
  ...shortPaths.flatMap((path) => [
    [{ path, exists: true }],
    [{ path, exists: false }],
  ]),
  [
    { path: [aOut], exists: true },
    { path: [aOut, bOut], exists: false },
  ],
  [
    { path: [aOut, bOut], exists: true },
    { path: [aOut, aIn], exists: true },
  ],
  [
    { path: [aOut, bOut, bOut], exists: true },
    { path: [bIn], exists: false },
  ],
];
const groupBys: (readonly Step[] | undefined)[] = [
  undefined,
  ...shortPaths,
  ...longPaths,
];

const describeQuery = (query: Query) =>
  JSON.stringify({
    where: query.where.map(
      ({ path, exists }) =>
        `${exists ? "" : "!"}${path.map((step) => `${step.linkType}${step.direction === "outgoing" ? ">" : "<"}`).join("")}`,
    ),
    groupBy: query.groupBy?.map(
      (step) => `${step.linkType}${step.direction === "outgoing" ? ">" : "<"}`,
    ),
    maxExamples: query.maxExamples,
  });

describe("the join against an independent walk", () => {
  test("agrees on bases, qualifying count, groups and example ids over an enumerated family", () => {
    const mismatches: unknown[] = [];
    let cases = 0;
    for (const world of worlds) {
      const { counted, linksByType, baseOf } = deliver(world);
      for (const where of wheres) {
        for (const groupBy of groupBys) {
          const query: Query = {
            where,
            ...(groupBy === undefined ? {} : { groupBy }),
            maxExamples: 3,
          };
          cases += 1;
          const expected = witness(world, query);
          const joined = hashEntityJoinCount(
            toInput(query),
            counted,
            linksByType,
          );
          if ("reason" in joined) {
            mismatches.push({
              world: world.name,
              query: describeQuery(query),
              stop: joined.reason,
            });
            continue;
          }
          const actual: Expected = {
            ofType: joined.ofType,
            count: joined.count,
            examples: joined.examples.map(({ entityId }) => entityId),
            ...(joined.groups === undefined
              ? {}
              : {
                  groups: Object.fromEntries(
                    [...joined.groups]
                      .map(
                        ([key, count]) =>
                          [key === null ? none : baseOf(key), count] as const,
                      )
                      .sort(([a], [b]) => (a < b ? -1 : 1)),
                  ),
                }),
          };
          if (JSON.stringify(actual) !== JSON.stringify(expected)) {
            mismatches.push({
              world: world.name,
              query: describeQuery(query),
              expected,
              actual,
            });
          }
        }
      }
    }
    expect(cases).toBe(worlds.length * wheres.length * groupBys.length);
    expect(mismatches.slice(0, 3)).toEqual([]);
  });

  test("the fixed discriminators hold in the witness itself", () => {
    const world = makeWorld({
      parallel: true,
      linkDraft: true,
      nodeDrafts: true,
      reversed: false,
    });
    // Diamond and parallel links: s1 reaches t by two walks, s2 by two links, each once.
    expect(
      witness(world, { where: [], groupBy: [aOut, bOut], maxExamples: 0 })
        .groups,
    ).toEqual({
      t: 3,
      m1: 3,
      u: 1,
      [none]: 2,
    });
    // Dead branch s3→m3 beside a surviving s3→m1: no (none) for s3.
    expect(
      witness(world, {
        where: [{ path: [aOut, aOut], exists: true }],
        groupBy: [aOut, bOut],
        maxExamples: 5,
      }),
    ).toEqual({
      ofType: 5,
      count: 3,
      examples: ["w~s1", "w~s2", "w~s3~d2"],
      groups: { m1: 3, t: 3, u: 1 },
    });
    // Direction is literal: only s2 has an incoming A (a7, from m1).
    expect(
      witness(world, { where: [{ path: [aIn], exists: true }], maxExamples: 5 })
        .examples,
    ).toEqual(["w~s2"]);
  });
});

/** Pages `rows` cut at `cuts` (cumulative row offsets), labels stripped. */
const partitioned = (
  rows: readonly HashJoinEntity[],
  cuts: readonly number[],
) => {
  const ends = [
    ...cuts.filter((cut) => cut > 0 && cut < rows.length),
    rows.length,
  ];
  return (cursor: number | undefined) => {
    const start = cursor ?? 0;
    const end = ends.find((cut) => cut > start) ?? rows.length;
    return {
      entities: rows.slice(start, end).map(({ label: _label, ...row }) => row),
      ...(end < rows.length ? { cursor: end } : {}),
    };
  };
};

describe("the paged count against the independent walk", () => {
  const world = makeWorld({
    parallel: true,
    linkDraft: true,
    nodeDrafts: true,
    reversed: true,
  });
  const queries: Query[] = [
    {
      where: [{ path: [aOut, aOut], exists: true }],
      groupBy: [aOut, bOut],
      maxExamples: 4,
    },
    {
      where: [{ path: [aOut, bOut], exists: false }],
      groupBy: [aOut],
      maxExamples: 2,
    },
    {
      where: [
        { path: [aOut], exists: true },
        { path: [bIn], exists: false },
      ],
      groupBy: [aOut, bOut, bOut],
      maxExamples: 5,
    },
  ];

  /**
   * A graph whose counted and link selectors page the delivered rows at the
   * given cuts, with no labels as the page adapter gives them, and whose by-id
   * read returns every visible edition of those bases, matching or not.
   */
  const graphFor = (cuts: readonly number[]) => {
    const { counted, linksByType, baseOf, toEntity } = deliver(world);
    const byId = world.nodes.map((row) => toEntity(row, row.label));
    const pagesOf = (
      selector: Parameters<HashJoinGraph<number>["page"]>[0],
    ) => {
      if ("entityIds" in selector) {
        const rows = byId.filter(({ entityId }) =>
          selector.entityIds.includes(idOf(baseOf(entityId))),
        );
        return (cursor: number | undefined) => ({
          entities: cursor === undefined ? rows : [],
        });
      }
      const key = selector.entityTypes?.[0];
      return partitioned(
        key === "Source" ? counted : (linksByType.get(key ?? "") ?? []),
        cuts,
      );
    };
    const graph: HashJoinGraph<number> = {
      size: (selector) =>
        Promise.resolve(
          selector.entityTypes?.[0] === "Source"
            ? counted.length
            : (linksByType.get(selector.entityTypes?.[0] ?? "")?.length ?? 0),
        ),
      page: (selector, _limit, cursor) =>
        Promise.resolve(pagesOf(selector)(cursor)),
    };
    return { graph, baseOf };
  };

  const labelOf = (entityId: string) =>
    world.nodes.find((row) => idOf(row.base, row.draft) === entityId)?.label;

  test.each([
    {
      partition: "one row a page",
      cuts: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
    },
    { partition: "uneven pages", cuts: [3, 4, 9] },
  ])(
    "matches the witness for every query and maxGroups, paged as $partition",
    async ({ cuts }) => {
      for (const query of queries) {
        const expected = witness(world, query);
        const expectedGroups = Object.entries(expected.groups ?? {});
        for (const maxGroups of [500, 1]) {
          const { graph, baseOf } = graphFor(cuts);
          // eslint-disable-next-line no-await-in-loop -- one small case at a time keeps failures readable
          const result = await runHashEntityJoinCount(
            { ...toInput(query), maxGroups },
            "default",
            graph,
            new AbortController().signal,
          );
          const context = `${describeQuery(query)} maxGroups ${maxGroups}`;
          expect(result.outcome, context).toBe("counted");
          if (result.outcome !== "counted") {
            continue;
          }
          expect(
            { ofType: result.ofType, count: result.count },
            context,
          ).toEqual({
            ofType: expected.ofType,
            count: expected.count,
          });
          expect(result.examples, context).toEqual(
            expected.examples.map((entityId) => ({
              entityId,
              label: labelOf(entityId),
            })),
          );
          // Kept: entity groups by count then base id, then (none); the rest summed.
          const ranked = expectedGroups
            .filter(([key]) => key !== none)
            .sort(([a, x], [b, y]) => y - x || idOf(a).localeCompare(idOf(b)));
          const kept = ranked.slice(0, maxGroups);
          const rest = ranked.slice(maxGroups);
          const noneCount = expected.groups?.[none];
          expect(
            (result.groups ?? [])
              .map((group) =>
                group.kind === "none"
                  ? { key: none, kind: "none", count: group.count }
                  : {
                      key: baseOf(group.entity.entityId),
                      kind: group.kind,
                      count: group.count,
                    },
              )
              .sort((a, b) => (a.key < b.key ? -1 : 1)),
            context,
          ).toEqual(
            [
              ...kept.map(([key, count]) => ({
                key,
                kind: world.nodes.some((row) => row.base === key)
                  ? "entity"
                  : "unread",
                count,
              })),
              ...(noneCount === undefined
                ? []
                : [{ key: none, kind: "none", count: noneCount }]),
            ].sort((a, b) => (a.key < b.key ? -1 : 1)),
          );
          expect(result.otherGroups, context).toEqual(
            rest.length === 0
              ? undefined
              : {
                  groups: rest.length,
                  count: rest.reduce((sum, [, count]) => sum + count, 0),
                },
          );
        }
      }
    },
  );
});
