/**
 * An independent witness for the count by links: a small symbolic world of
 * base nodes and reified, typed links, each row keeping its base apart from its
 * edition, and an expected count computed by enumerating literal forward walks.
 *
 * The witness shares only input and output types with the join: it never calls
 * the join's planning, deduplication, indexing or grouping, the input
 * normalizers, or `hashBaseEntityId`. Production ids are built from symbols
 * (`w~base`, `w~base~draft`) and never parsed back.
 *
 * Every comparison goes through one checker, `brokenLaws`, which names the law
 * an observation breaks: `ofType`, `count`, `edition` (which editions are the
 * examples), `label` (an example's label is its own edition's), `membership`
 * (a source counts once under each end it reaches) and `none` (once under
 * `(none)` when it reaches no end). The checker is calibrated on a hand-pinned
 * observation of the `partlyDeadPair` world by corrupting one fact at a time.
 *
 * Generated histories (the last suite) page small symbolic worlds through
 * `runHashEntityJoinCount` with a fixed seed, check the same laws plus the top
 * `maxGroups` cutoff (`cutoff`, `rank`, `omitted`, `groupLabel`), and count
 * the cases they reach; fast-check shrinks a failure and prints a replay path.
 *
 * Limits: rows are those already delivered to the join. The fake graph pages
 * prefiltered rows, so it says nothing about how HASH matches selectors,
 * anchors endpoints or authorizes webs. Group slicing, refusal, incomplete
 * and cancellation are covered in `join-count.test.ts`.
 */
import { isDeepStrictEqual } from "node:util";

import { fc } from "@fast-check/vitest";
import { describe, expect, test } from "vitest";

import {
  type HashJoinEntity,
  type HashJoinGraph,
  type HashJoinSelector,
  hashEntityJoinCount,
  runHashEntityJoinCount,
} from "./join-count";

import type {
  HashEntityCountInput,
  HashEntityCountJoinResult,
} from "./graph-reads";

type Edition = { readonly base: string; readonly draft?: string };
/** A node edition, and whether the counted selector matches it. */
type NodeRow = Edition & { readonly counted: boolean; readonly label: string };
type LinkRow = Edition & {
  readonly linkType: "A" | "B";
  readonly from: string;
  readonly to: string;
};

const idOf = ({ base, draft }: Edition) =>
  draft === undefined ? `w~${base}` : `w~${base}~${draft}`;

const nodeRow = (
  base: string,
  draft: string | undefined,
  counted: boolean,
) => ({
  base,
  ...(draft === undefined ? {} : { draft }),
  counted,
  label: `${base.toUpperCase()}${draft === undefined ? "" : ` ${draft}`}`,
});
const source = (base: string, draft?: string): NodeRow =>
  nodeRow(base, draft, true);
const other = (base: string, draft?: string): NodeRow =>
  nodeRow(base, draft, false);
const link = (
  base: string,
  linkType: "A" | "B",
  from: string,
  to: string,
  draft?: string,
): LinkRow => ({
  base,
  ...(draft === undefined ? {} : { draft }),
  linkType,
  from,
  to,
});

/** Each base's editions together, live first. `u` is reached but never read. */
const nodes: readonly NodeRow[] = [
  source("s1"),
  other("s1", "d9"), // a draft the counted read doesn't match
  source("s2"),
  source("s3"),
  source("s4"),
  source("s5"), // no links
  source("s6"),
  source("s7"), // matches live and as d3 and d2, not as d1
  source("s7", "d3"),
  other("s7", "d1"),
  source("s7", "d2"),
  other("s8"),
  source("s8", "d1"), // matches only as its draft
  ...["m1", "m2", "m3", "m4", "t"].map((base) => other(base)),
];
const links: readonly LinkRow[] = [
  link("a1", "A", "s1", "m1"), // s1's diamond to t, by m1 and m2
  link("a2", "A", "s1", "m2"),
  link("a3", "A", "s2", "m1"), // two parallel links s2→m1
  link("a4", "A", "s2", "m1"),
  link("a5", "A", "s3", "m1"), // a surviving branch beside a dead one
  link("a6", "A", "s3", "m3"),
  link("a7", "A", "s4", "m3"), // two branches, both dead after A
  link("a8", "A", "s4", "m4"),
  link("a9", "A", "s6", "m2"), // its draft moves it to s6→u
  link("a9", "A", "s6", "u", "d1"),
  link("a10", "A", "m1", "s2"), // a cycle back into s2
  link("a11", "A", "s7", "m4"),
  link("b1", "B", "m1", "t"),
  link("b2", "B", "m2", "t"),
  link("b3", "B", "m1", "m1"), // a self link
  link("b4", "B", "t", "s1"), // a cycle back into s1
  link("b5", "B", "u", "t"),
];

/** A symbolic graph: node editions, and link editions between bases. */
type World = {
  readonly nodes: readonly NodeRow[];
  readonly links: readonly LinkRow[];
};

/** The discriminating world: every shape above, in one graph. */
const joinWorld: World = { nodes, links };

/** The rows of `world` whose base is one of `bases`, all their editions. */
const subsetOf = (world: World, bases: readonly string[]): World => ({
  nodes: world.nodes.filter((row) => bases.includes(row.base)),
  links: world.links.filter((row) => bases.includes(row.base)),
});

/**
 * Two sources grouped by `A> B> B<`: s3 reaches m1 by two walks
 * (s3→m1→t←m1, and s3→m1→m1←m1 over m1's self link) beside a branch that dies
 * at m3; s4's branches to m3 and m4 both die. Hand count: 2 sources, m1:1,
 * (none):1. Neither has a draft: `joinWorld`'s s7 separates the example
 * edition from group membership.
 */
const partlyDeadPair = subsetOf(joinWorld, [
  "s3",
  "s4",
  "m1",
  "m3",
  "m4",
  "t",
  "a5",
  "a6",
  "a7",
  "a8",
  "b1",
  "b3",
]);

type Order = "live first" | "drafts first";

/** The rows in base order, each base's editions live first or reversed. */
const deliver = <Row extends Edition>(rows: readonly Row[], order: Order) => {
  const byBase = new Map<string, Row[]>();
  for (const row of rows) {
    byBase.set(row.base, [...(byBase.get(row.base) ?? []), row]);
  }
  return [...byBase.values()].flatMap((editions) =>
    order === "live first" ? editions : editions.toReversed(),
  );
};

/** One edition per base, in first-seen base order: least draft, else live. */
const representatives = <Row extends Edition>(rows: readonly Row[]) => {
  const byBase = new Map<string, Row>();
  for (const row of rows) {
    const kept = byBase.get(row.base);
    const better =
      kept === undefined ||
      (row.draft !== undefined &&
        (kept.draft === undefined || row.draft < kept.draft));
    if (better) {
      byBase.set(row.base, row);
    }
  }
  return [...byBase.values()];
};

/** A path as hops `A>` (outgoing) or `B<` (incoming); `!` negates a where. */
type Query = { readonly where?: readonly string[]; readonly groupBy?: string };

const none = "(none)";

const toInput = ({ where, groupBy }: Query): HashEntityCountInput => {
  const path = (hops: string) =>
    hops.split(" ").map((hop) => ({
      linkType: hop.slice(0, 1),
      direction: hop.endsWith(">")
        ? ("outgoing" as const)
        : ("incoming" as const),
    }));
  return {
    entityTypes: ["Source"],
    includeDrafts: true,
    ...(where === undefined
      ? {}
      : {
          where: where.map((condition) => ({
            path: path(condition.replace("!", "")),
            exists: !condition.startsWith("!"),
          })),
        }),
    ...(groupBy === undefined ? {} : { groupBy: { path: path(groupBy) } }),
    maxExamples: 20,
  };
};

type Expected = {
  readonly ofType: number;
  readonly count: number;
  readonly examples: readonly string[];
  /** Production base id, or `(none)`, to count. */
  readonly groups?: Readonly<Record<string, number>>;
};

/**
 * Each counted base once as its representative; every literal walk enumerated
 * hop by hop (an incoming hop walks a link backwards); `where` conditions
 * ANDed on whether any walk ends; each qualifying base counted once under
 * every distinct final base, or once under `(none)`.
 */
const witness = (
  query: Query,
  order: Order,
  { nodes: worldNodes, links: worldLinks }: World = joinWorld,
): Expected => {
  const sources = representatives(
    deliver(worldNodes, order).filter((row) => row.counted),
  );
  const edges = representatives(deliver(worldLinks, order));
  const ends = (start: string, hops: string) => {
    let walks = [start];
    for (const hop of hops.split(" ")) {
      const forward = hop.endsWith(">");
      walks = walks.flatMap((at) =>
        edges
          .filter(
            (edge) =>
              hop.startsWith(edge.linkType) &&
              (forward ? edge.from : edge.to) === at,
          )
          .map((edge) => (forward ? edge.to : edge.from)),
      );
    }
    return new Set(walks);
  };
  const qualifying = sources.filter(({ base }) =>
    (query.where ?? []).every(
      (condition) =>
        ends(base, condition.replace("!", "")).size > 0 !==
        condition.startsWith("!"),
    ),
  );
  const { groupBy } = query;
  let groups: Record<string, number> | undefined;
  if (groupBy !== undefined) {
    groups = {};
    for (const { base } of qualifying) {
      const reached = [...ends(base, groupBy)].map((end) =>
        idOf({ base: end }),
      );
      for (const key of reached.length === 0 ? [none] : reached) {
        groups[key] = (groups[key] ?? 0) + 1;
      }
    }
  }
  return {
    ofType: sources.length,
    count: qualifying.length,
    examples: qualifying.map(idOf),
    ...(groups === undefined ? {} : { groups }),
  };
};

const toEntity = (row: NodeRow | LinkRow): HashJoinEntity => ({
  entityId: idOf(row),
  ...("linkType" in row
    ? {
        linkData: {
          leftEntityId: idOf({ base: row.from }),
          rightEntityId: idOf({ base: row.to }),
        },
      }
    : {}),
});

/**
 * The rows a read by this selector delivers: bulk reads unlabelled, as the
 * page adapter gives them; a lookup by base id every edition, labelled.
 */
const rowsFor = (
  selector: HashJoinSelector,
  order: Order,
  { nodes: worldNodes, links: worldLinks }: World = joinWorld,
) => {
  if ("entityIds" in selector) {
    return worldNodes
      .filter((row) => selector.entityIds.includes(idOf({ base: row.base })))
      .map((row) => Object.assign(toEntity(row), { label: row.label }));
  }
  const [type] = selector.entityTypes ?? [];
  return type === "Source"
    ? deliver(worldNodes, order)
        .filter((row) => row.counted)
        .map(toEntity)
    : deliver(worldLinks, order)
        .filter((row) => row.linkType === type)
        .map(toEntity);
};

/** A group's key, as the witness keys it, and its count. */
type GroupCount = readonly [key: string, count: number];

/** What a join or a paged count answered, keyed as the witness keys it. */
type Observation = {
  readonly ofType: number;
  readonly count: number;
  readonly examples: readonly {
    readonly entityId: string;
    readonly label?: string;
  }[];
  /** Every group as listed, so a key listed twice stays twice. */
  readonly groups?: readonly GroupCount[];
};

const laws = [
  "ofType",
  "count",
  "edition",
  "label",
  "membership",
  "none",
] as const;

type Law = (typeof laws)[number];

/**
 * The laws `observed` breaks against the witness's `expected`, each with what
 * it expected and got; none when they agree on every fact. `label` applies
 * only to labelled observations: each example must carry its own edition's
 * label in `labels`, whatever edition it is. It never throws, so a broken law
 * can't be mistaken for a crash.
 */
const brokenLaws = (
  observed: Observation,
  expected: Expected,
  labels?: World,
): { law: Law; expected: unknown; actual: unknown }[] => {
  // Compared as sorted lists, not records, so a key listed twice breaks a law.
  const entityGroups = (groups?: readonly GroupCount[]) =>
    groups
      ?.filter(([key]) => key !== none)
      .toSorted(([one], [two]) => one.localeCompare(two));
  const noneCounts = (groups?: readonly GroupCount[]) =>
    groups?.filter(([key]) => key === none).map(([, count]) => count);
  const expectedGroups =
    expected.groups === undefined ? undefined : Object.entries(expected.groups);
  const facts: Record<Law, readonly [unknown, unknown]> = {
    ofType: [expected.ofType, observed.ofType],
    count: [expected.count, observed.count],
    edition: [
      expected.examples,
      observed.examples.map(({ entityId }) => entityId),
    ],
    label:
      labels === undefined
        ? [undefined, undefined]
        : [
            observed.examples.map(
              ({ entityId }) =>
                labels.nodes.find((row) => idOf(row) === entityId)?.label,
            ),
            observed.examples.map(({ label }) => label),
          ],
    membership: [entityGroups(expectedGroups), entityGroups(observed.groups)],
    none: [noneCounts(expectedGroups), noneCounts(observed.groups)],
  };
  return laws.flatMap((law) => {
    const [want, got] = facts[law];
    return isDeepStrictEqual(want, got)
      ? []
      : [{ law, expected: want, actual: got }];
  });
};

/** The row-level join's answer. */
const joined = (query: Query, order: Order): Observation => {
  const result = hashEntityJoinCount(
    toInput(query),
    rowsFor({ entityTypes: ["Source"] }, order),
    new Map(
      (["A", "B"] as const).map((type) => [
        type,
        rowsFor({ entityTypes: [type] }, order),
      ]),
    ),
  );
  if ("reason" in result) {
    throw new Error(result.reason);
  }
  return {
    ofType: result.ofType,
    count: result.count,
    examples: result.examples.map(({ entityId }) => ({ entityId })),
    ...(result.groups === undefined
      ? {}
      : {
          groups: [...result.groups].map(([key, count]): GroupCount => [
            key ?? none,
            count,
          ]),
        }),
  };
};

const orders: readonly Order[] = ["live first", "drafts first"];
const allExamples = ["s1", "s2", "s3", "s4", "s5", "s6", "s7~d2", "s8~d1"].map(
  (id) => `w~${id}`,
);

describe("the join against an independent walk", () => {
  // Hand-checked, so the witness is pinned as well as the join.
  test.for(
    orders.flatMap(
      (
        order,
      ): { order: Order; name: string; query: Query; expected: Expected }[] => [
        {
          order,
          name: "parallel links count once; s6 takes its draft link to u",
          query: { groupBy: "A>" },
          expected: {
            ofType: 8,
            count: 8,
            examples: allExamples,
            groups: {
              "w~m1": 3,
              "w~m2": 1,
              "w~m3": 2,
              "w~m4": 2,
              "w~u": 1,
              [none]: 2,
            },
          },
        },
        {
          order,
          name: "a diamond counts once; a partly dead branch adds no (none)",
          query: { where: ["A> B>"], groupBy: "A> B>" },
          expected: {
            ofType: 8,
            count: 4,
            examples: ["w~s1", "w~s2", "w~s3", "w~s6"],
            groups: { "w~t": 4, "w~m1": 3 },
          },
        },
        {
          order,
          name: "a wholly dead pair (s4), like one dead hop (s7), is (none)",
          query: { where: ["A>", "!A> B>"], groupBy: "A> B>" },
          expected: {
            ofType: 8,
            count: 2,
            examples: ["w~s4", "w~s7~d2"],
            groups: { [none]: 2 },
          },
        },
      ],
    ),
  )("$name, $order", ({ query, order, expected }) => {
    expect(witness(query, order), "witness").toEqual(expected);
    expect(brokenLaws(joined(query, order), expected), "join").toEqual([]);
  });

  const queries: readonly Query[] = [
    { groupBy: "A<" },
    { groupBy: "A> A<" },
    { groupBy: "A> B> B>" },
    { groupBy: "A< A> B>" },
    { where: ["!A> B>"], groupBy: "A>" },
    { where: ["A>", "!B<"], groupBy: "A> B>" },
    { where: ["A<", "A> B>"], groupBy: "B<" },
    { where: ["!A>", "!B<"] },
    { where: ["A> A< A>", "!A> B> B>"], groupBy: "A> B> B<" },
  ];
  test.for(
    orders.flatMap((order) =>
      queries.map((query) => ({ order, query, name: JSON.stringify(query) })),
    ),
  )("agrees on $name, $order", ({ query, order }) => {
    expect(brokenLaws(joined(query, order), witness(query, order))).toEqual([]);
  });
});

/**
 * Bulk reads page `pageSize` rows at a time, live first; a lookup by id is one
 * page of every edition, labelled.
 */
const graphOf = (pageSize: number, world: World): HashJoinGraph<number> => ({
  isExternal: () => false,
  size: (selector) =>
    Promise.resolve(rowsFor(selector, "live first", world).length),
  page: (selector, _limit, cursor = 0) => {
    const rows = rowsFor(selector, "live first", world);
    const end = "entityIds" in selector ? rows.length : cursor + pageSize;
    return Promise.resolve({
      entities: rows.slice(cursor, end),
      ...(end < rows.length ? { cursor: end } : {}),
    });
  },
});

/** The paged count's answer, through `runHashEntityJoinCount`. */
const countedAnswer = async (
  query: Query,
  pageSize: number,
  world: World,
): Promise<CountedAnswer> => {
  const result = await runHashEntityJoinCount(
    { ...toInput(query), maxGroups: 500 },
    "default",
    graphOf(pageSize, world),
    new AbortController().signal,
  );
  if (result.outcome !== "counted") {
    throw new Error(`Expected a count, got ${result.outcome}.`);
  }
  expect(result.otherGroups, "otherGroups").toBeUndefined();
  return result;
};

/** A paged answer keyed as the witness keys it. */
const observationOf = (result: CountedAnswer): Observation => ({
  ofType: result.ofType,
  count: result.count,
  examples: result.examples,
  ...(result.groups === undefined
    ? {}
    : {
        groups: result.groups.map((group): GroupCount => [
          group.kind === "none" ? none : group.entity.entityId,
          group.count,
        ]),
      }),
});

const counted = async (query: Query, pageSize: number, world: World) =>
  observationOf(await countedAnswer(query, pageSize, world));

describe("the paged count against the independent walk", () => {
  const query: Query = { where: ["A>", "!B<"], groupBy: "A> B>" };

  test.for([1, 3])(
    "counts, groups and labels the exact example editions, %i rows a page",
    async (pageSize) => {
      // A label lookup by base id returns s7's unmatched d1 beside the d2 it counted.
      const expected = witness(query, "live first");
      expect(expected).toEqual({
        ofType: 8,
        count: 5,
        examples: ["w~s2", "w~s3", "w~s4", "w~s6", "w~s7~d2"],
        groups: { "w~t": 3, "w~m1": 2, [none]: 2 },
      });
      const observed = await counted(query, pageSize, joinWorld);
      expect(brokenLaws(observed, expected, joinWorld)).toEqual([]);
      // An example cites its id and label only: no `external` mark, nothing else.
      expect(observed.examples).toEqual(
        observed.examples.map(({ entityId, label }) => ({ entityId, label })),
      );
    },
  );
});

/**
 * The checker must reject a wrong answer under the law it breaks, and only
 * that law: one fact of a passing paged answer is changed at a time.
 */
describe("the checker against corrupted counts", () => {
  test("the partly dead pair: m1 once, (none) once", async () => {
    const query: Query = { groupBy: "A> B> B<" };
    const expected = witness(query, "live first", partlyDeadPair);
    expect(expected).toEqual({
      ofType: 2,
      count: 2,
      examples: ["w~s3", "w~s4"],
      groups: { "w~m1": 1, [none]: 1 },
    });
    const observed = await counted(query, 1, partlyDeadPair);
    const lawsWith = (groups: Record<string, number>) =>
      brokenLaws({ ...observed, groups: Object.entries(groups) }, expected).map(
        ({ law }) => law,
      );
    expect(brokenLaws(observed, expected, partlyDeadPair)).toEqual([]);
    expect(lawsWith({ "w~m1": 2, [none]: 1 }), "s3 once per walk").toEqual([
      "membership",
    ]);
    expect(lawsWith({ "w~m1": 1, [none]: 2 }), "s3's dead branch").toEqual([
      "none",
    ]);
    expect(lawsWith({ "w~m1": 1 }), "s4's dead frontier").toEqual(["none"]);
    const lawsOf = (corrupted: Observation) =>
      brokenLaws(corrupted, expected).map(({ law }) => law);
    expect(lawsOf({ ...observed, count: 3 })).toEqual(["count"]);
    expect(lawsOf({ ...observed, ofType: 3 })).toEqual(["ofType"]);
  });

  test("s7's example is its draft d2, with d2's label", async () => {
    // s7 is counted live and as d3 and d2; d1 doesn't match the counted read.
    const query: Query = { where: ["A>", "!A> B>"] };
    const expected = witness(query, "live first");
    expect(expected).toEqual({
      ofType: 8,
      count: 2,
      examples: ["w~s4", "w~s7~d2"],
    });
    const observed = await counted(query, 1, joinWorld);
    const lawsWithS7 = (s7: { entityId: string; label: string }) =>
      brokenLaws(
        { ...observed, examples: [...observed.examples.slice(0, 1), s7] },
        expected,
        joinWorld,
      ).map(({ law }) => law);
    expect(brokenLaws(observed, expected, joinWorld)).toEqual([]);
    expect(lawsWithS7({ entityId: "w~s7~d2", label: "S7 d1" })).toEqual([
      "label",
    ]);
    expect(lawsWithS7({ entityId: "w~s7~d1", label: "S7 d1" })).toEqual([
      "edition",
    ]);
  });

  test("a paged group listed twice", async () => {
    const query: Query = { groupBy: "A> B> B<" };
    const expected = witness(query, "live first", partlyDeadPair);
    const answer = await countedAnswer(query, 1, partlyDeadPair);
    const m1 = answer.groups?.find(({ kind }) => kind === "entity");
    const dead = answer.groups?.find(({ kind }) => kind === "none");
    if (m1 === undefined || dead === undefined) {
      throw new Error("Expected an m1 group and a (none) group.");
    }
    const lawsWith = (groups: NonNullable<CountedAnswer["groups"]>) =>
      brokenLaws(observationOf({ ...answer, groups }), expected).map(
        ({ law }) => law,
      );
    expect(lawsWith([m1, dead])).toEqual([]);
    expect(lawsWith([m1, m1, dead]), "m1 twice").toEqual(["membership"]);
    expect(lawsWith([m1, dead, dead]), "(none) twice").toEqual(["none"]);
  });
});

/** A paged count that answered, as `runHashEntityJoinCount` returns it. */
type CountedAnswer = Extract<HashEntityCountJoinResult, { outcome: "counted" }>;

/** How many rows each successive page of a read gives, cycling. */
type Partitions = Readonly<Record<"Source" | "A" | "B" | "ids", number[]>>;

/**
 * Like `graphOf`, but each read pages by its own partition, and every page it
 * serves is recorded by read (`Source`, `A`, `B`, or `ids` for a lookup by id).
 */
const partitionedGraph = (
  world: World,
  order: Order,
  partitions: Partitions,
  pages: string[],
): HashJoinGraph<{ readonly at: number; readonly page: number }> => {
  const keyOf = (selector: HashJoinSelector) =>
    "entityIds" in selector
      ? "ids"
      : selector.entityTypes?.[0] === "A" || selector.entityTypes?.[0] === "B"
        ? selector.entityTypes[0]
        : "Source";
  return {
    isExternal: () => false,
    size: (selector) => Promise.resolve(rowsFor(selector, order, world).length),
    page: (selector, _limit, cursor = { at: 0, page: 0 }) => {
      const key = keyOf(selector);
      const rows = rowsFor(selector, order, world);
      const sizes = partitions[key];
      const end = cursor.at + (sizes[cursor.page % sizes.length] ?? 1);
      pages.push(key);
      return Promise.resolve({
        entities: rows.slice(cursor.at, end),
        ...(end < rows.length
          ? { cursor: { at: end, page: cursor.page + 1 } }
          : {}),
      });
    },
  };
};

/** A generated history: a world, how it is delivered, and one count over it. */
type History = {
  readonly world: World;
  readonly order: Order;
  readonly query: Query;
  readonly maxGroups: number;
  readonly maxExamples: number;
  readonly partitions: Partitions;
};

/**
 * The witness's key for a group citing `entityId`: the base id of the stored
 * edition it names, or the id itself for an entity with no stored row.
 */
const groupKey = (rowById: ReadonlyMap<string, NodeRow>, entityId: string) => {
  const cited = rowById.get(entityId);
  return cited === undefined ? entityId : idOf({ base: cited.base });
};

/**
 * The laws a paged answer breaks against the witness when only the top
 * `maxGroups` entity groups are listed. Ranking is judged pairwise, never by
 * re-sorting: every retained group outranks every omitted one (a larger count,
 * or an equal count and a lesser base id). `omitted` tallies the omitted
 * groups and their membership mass (a source counts once under each group),
 * not distinct sources. `groupLabel`: a group cites an edition of its own
 * base with that edition's label, and is `unread` only when its base has no
 * row at all. Each base is listed once, and `(none)` at most once: `cutoff`
 * counts distinct bases, and `membership` and `none` keep a repeat.
 */
const brokenTopGroupLaws = (
  answer: CountedAnswer,
  expected: Expected,
  { world, maxGroups }: Pick<History, "world" | "maxGroups">,
) => {
  if (expected.groups === undefined) {
    return answer.groups === undefined && answer.otherGroups === undefined
      ? []
      : [{ law: "membership", expected: undefined, actual: answer.groups }];
  }
  const rowById = new Map(world.nodes.map((row) => [idOf(row), row]));
  const listed = (answer.groups ?? []).flatMap((group) =>
    group.kind === "none"
      ? []
      : [{ key: groupKey(rowById, group.entity.entityId), group }],
  );
  const expectedCount = (key: string) => expected.groups?.[key];
  const entityGroups = Object.entries(expected.groups).filter(
    ([key]) => key !== none,
  );
  const listedKeys = new Set(listed.map(({ key }) => key));
  const omitted = entityGroups.filter(([key]) => !listedKeys.has(key));
  const outranks = (kept: string, dropped: readonly [string, number]) => {
    const keptCount = expectedCount(kept) ?? 0;
    return (
      keptCount > dropped[1] ||
      (keptCount === dropped[1] && kept.localeCompare(dropped[0]) < 0)
    );
  };
  const hasRows = (key: string) =>
    world.nodes.some((row) => idOf({ base: row.base }) === key);
  const facts = {
    none: [
      expected.groups[none] === undefined ? [] : [expected.groups[none]],
      (answer.groups ?? []).flatMap((group) =>
        group.kind === "none" ? [group.count] : [],
      ),
    ],
    membership: [
      [...listedKeys].map((key) => [key, expectedCount(key)]),
      listed.map(({ key, group }) => [key, group.count]),
    ],
    cutoff: [Math.min(maxGroups, entityGroups.length), listedKeys.size],
    rank: [
      [],
      listed.flatMap(({ key }) =>
        omitted
          .filter((dropped) => !outranks(key, dropped))
          .map(
            ([droppedKey, count]) =>
              `${key} (${expectedCount(key)}) kept over ${droppedKey} (${count})`,
          ),
      ),
    ],
    omitted: [
      omitted.length === 0
        ? undefined
        : {
            groups: omitted.length,
            count: omitted.reduce((sum, [, count]) => sum + count, 0),
          },
      answer.otherGroups,
    ],
    groupLabel: [
      listed.map(({ key, group }) => ({
        key,
        kind: hasRows(key) ? "entity" : "unread",
        label:
          group.kind === "entity"
            ? rowById.get(group.entity.entityId)?.label
            : undefined,
      })),
      listed.map(({ key, group }) => ({
        key,
        kind: group.kind,
        label: group.kind === "entity" ? group.entity.label : undefined,
      })),
    ],
  } satisfies Record<string, readonly [unknown, unknown]>;
  return Object.entries(facts).flatMap(([law, [want, got]]) =>
    isDeepStrictEqual(want, got) ? [] : [{ law, expected: want, actual: got }],
  );
};

/**
 * Every law a history's paged count breaks against the witness, and the
 * pages it was served. `maxExamples` keeps the first qualifying sources.
 */
const checkHistory = async (history: History) => {
  const { world, order, query, maxGroups, maxExamples, partitions } = history;
  const pages: string[] = [];
  const answer = await runHashEntityJoinCount(
    { ...toInput(query), maxGroups, maxExamples },
    "default",
    partitionedGraph(world, order, partitions, pages),
    new AbortController().signal,
  );
  const expected = witness(query, order, world);
  if (answer.outcome !== "counted") {
    return {
      expected,
      pages,
      broken: [{ law: "outcome", expected: "counted", actual: answer }],
    };
  }
  const { groups: _groups, ...ungrouped } = expected;
  return {
    expected,
    answer,
    pages,
    broken: [
      ...brokenLaws(
        {
          ofType: answer.ofType,
          count: answer.count,
          examples: answer.examples,
        },
        { ...ungrouped, examples: expected.examples.slice(0, maxExamples) },
        world,
      ),
      ...brokenTopGroupLaws(answer, expected, history),
    ],
  };
};

const nodeBases = ["n0", "n1", "n2", "n3"] as const;
type Draft = "d1" | "d2" | undefined;
type PerEdition<Value> = Readonly<Record<"live" | "d1" | "d2", Value>>;

/** Some editions of a base, live first when present: maybe none, unread. */
const editionsArbitrary = (minLength: number) =>
  fc.subarray<Draft>([undefined, "d1", "d2"], { minLength });

/** One value for each edition a base might have. */
const perEdition = <Value>(
  value: fc.Arbitrary<Value>,
): fc.Arbitrary<PerEdition<Value>> =>
  fc.record({ live: value, d1: value, d2: value });

const pathArbitrary = fc
  .array(fc.constantFrom("A>", "A<", "B>", "B<"), {
    minLength: 1,
    maxLength: 3,
  })
  .map((hops) => hops.join(" "));

const queryArbitrary: fc.Arbitrary<Query> = fc
  .record({
    where: fc.array(
      fc
        .tuple(fc.boolean(), pathArbitrary)
        .map(([negated, path]) => (negated ? `!${path}` : path)),
      { maxLength: 2 },
    ),
    groupBy: fc.option(pathArbitrary, { nil: undefined }),
  })
  .map(({ where, groupBy }) => ({
    ...(where.length === 0 ? {} : { where }),
    ...(groupBy === undefined ? {} : { groupBy }),
  }));

/** A node's editions, and which of them the counted read matches. */
const nodeArbitrary = fc.record({
  counted: perEdition(fc.boolean()),
  drafts: editionsArbitrary(0),
});

/**
 * Small symbolic histories: four nodes (base order shuffled) whose editions
 * each may or may not match the counted read, `u` reached but never stored,
 * and up to seven links whose editions may each join different ends.
 */
const historyArbitrary: fc.Arbitrary<History> = fc.record({
  world: fc
    .record({
      nodeOrder: fc.shuffledSubarray([...nodeBases], {
        minLength: nodeBases.length,
      }),
      nodes: fc.record({
        n0: nodeArbitrary,
        n1: nodeArbitrary,
        n2: nodeArbitrary,
        n3: nodeArbitrary,
      }),
      links: fc.array(
        fc.record({
          linkType: fc.constantFrom("A" as const, "B" as const),
          ends: perEdition(
            fc.record({
              from: fc.constantFrom(...nodeBases),
              to: fc.constantFrom(...nodeBases, "u"),
            }),
          ),
          drafts: editionsArbitrary(1),
        }),
        { maxLength: 7 },
      ),
    })
    .map(({ nodeOrder, nodes: nodeEditions, links: linkEditions }): World => ({
      nodes: nodeOrder.flatMap((base) =>
        nodeEditions[base].drafts.map((draft) =>
          nodeRow(base, draft, nodeEditions[base].counted[draft ?? "live"]),
        ),
      ),
      links: linkEditions.flatMap(({ linkType, ends, drafts }, index) =>
        drafts.map((draft) => {
          const { from, to } = ends[draft ?? "live"];
          return link(`l${index}`, linkType, from, to, draft);
        }),
      ),
    })),
  order: fc.constantFrom(...orders),
  query: queryArbitrary,
  maxGroups: fc.integer({ min: 1, max: 3 }),
  maxExamples: fc.integer({ min: 0, max: 3 }),
  partitions: fc.record({
    Source: fc.array(fc.integer({ min: 1, max: 3 }), {
      minLength: 1,
      maxLength: 3,
    }),
    A: fc.array(fc.integer({ min: 1, max: 3 }), { minLength: 1, maxLength: 3 }),
    B: fc.array(fc.integer({ min: 1, max: 3 }), { minLength: 1, maxLength: 3 }),
    ids: fc.array(fc.integer({ min: 1, max: 3 }), {
      minLength: 1,
      maxLength: 3,
    }),
  }),
});

/** The cases a history reached, judged on its world, witness and answer. */
const reachedCases = (
  { world, order, query }: History,
  { expected, answer, pages }: Awaited<ReturnType<typeof checkHistory>>,
) => {
  const followed = new Set(
    [...(query.where ?? []), query.groupBy ?? ""].flatMap((path) =>
      [...path.matchAll(/[AB]/gu)].map(([type]) => type),
    ),
  );
  const followedLinks = world.links.filter(({ linkType }) =>
    followed.has(linkType),
  );
  const links = representatives(deliver(followedLinks, order));
  const rowById = new Map(world.nodes.map((row) => [idOf(row), row]));
  const listed = (answer?.groups ?? []).flatMap((group) =>
    group.kind === "none" ? [] : [groupKey(rowById, group.entity.entityId)],
  );
  const listedCounts = (answer?.groups ?? []).flatMap((group) =>
    group.kind === "none" ? [] : [group.count],
  );
  const [firstHop] = query.groupBy?.split(" ") ?? [];
  const groups = Object.entries(expected.groups ?? {});
  return {
    "split source edition": (answer?.examples ?? []).some(({ entityId }) => {
      const cited = rowById.get(entityId);
      return (
        cited?.draft !== undefined &&
        world.nodes.filter((row) => row.base === cited.base && row.counted)
          .length > 1
      );
    }),
    "split link edition": followedLinks.some((one) =>
      followedLinks.some(
        (two) =>
          two.base === one.base && (two.from !== one.from || two.to !== one.to),
      ),
    ),
    "parallel links": links.some((one, index) =>
      links
        .slice(index + 1)
        .some(
          (two) =>
            two.linkType === one.linkType &&
            two.from === one.from &&
            two.to === one.to,
        ),
    ),
    "dead path":
      firstHop !== undefined &&
      (witness(
        { where: [...(query.where ?? []), firstHop], groupBy: query.groupBy },
        order,
        world,
      ).groups?.[none] ?? 0) > 0,
    "source under several groups":
      groups.reduce((sum, [, count]) => sum + count, 0) > expected.count,
    "cutoff tie":
      answer?.otherGroups !== undefined &&
      groups.some(
        ([key, count]) =>
          key !== none &&
          !listed.includes(key) &&
          count === Math.min(...listedCounts),
      ),
    "omitted mass above omitted groups":
      (answer?.otherGroups?.count ?? 0) > (answer?.otherGroups?.groups ?? 0),
    "paged label lookup": pages.filter((key) => key === "ids").length > 1,
  };
};

/**
 * A cutoff tie that random worlds rarely build. n1 counts as its draft d1, and
 * its link l3's draft d1 moves l3 to n0. Grouped by `A>`: n3 2 (n0, n1 by l4),
 * u 2 (n0, n1), n0 1 (n1). With one group listed, n3 stays over u (equal
 * count, lesser id), and the two omitted groups carry three memberships from
 * two sources. Labels are looked up one row a page.
 */
const cutoffTieHistory: History = {
  world: {
    nodes: [source("n0"), source("n1"), source("n1", "d1"), other("n3")],
    links: [
      link("l0", "A", "n0", "n3"),
      link("l1", "A", "n0", "u"),
      link("l2", "A", "n1", "u"),
      link("l3", "A", "n1", "n3"),
      link("l3", "A", "n1", "n0", "d1"),
      link("l4", "A", "n1", "n3", "d1"),
    ],
  },
  order: "live first",
  query: { groupBy: "A>" },
  maxGroups: 1,
  maxExamples: 2,
  partitions: { Source: [1], A: [2, 1], B: [1], ids: [1] },
};

/**
 * Grouped by `A>` with two groups listed: n0 2 (a, b), n1 1 (a), and c under
 * (none). n0 has a draft d1, which its group cites, so its live edition can
 * cite the same base again.
 */
const topGroupsHistory: History = {
  world: {
    nodes: [
      source("a"),
      source("b"),
      source("c"),
      other("n0"),
      other("n0", "d1"),
      other("n1"),
    ],
    links: [
      link("l0", "A", "a", "n0"),
      link("l1", "A", "b", "n0"),
      link("l2", "A", "a", "n1"),
    ],
  },
  order: "live first",
  query: { groupBy: "A>" },
  maxGroups: 2,
  maxExamples: 3,
  partitions: { Source: [1], A: [1], B: [1], ids: [1] },
};

/**
 * The top-group checker must reject a listed group repeated in place of one
 * it omits: one base cited twice, by one edition or by two, or (none) twice.
 */
describe("the top-group checker against repeated groups", () => {
  test("each listed group is a distinct base, and (none) is listed once", async () => {
    const { expected, answer, broken } = await checkHistory(topGroupsHistory);
    expect(expected.groups).toEqual({ "w~n0": 2, "w~n1": 1, [none]: 1 });
    expect(broken).toEqual([]);
    const listed = answer?.groups ?? [];
    const n0 = listed.find(
      (group) => group.kind === "entity" && group.entity.entityId === "w~n0~d1",
    );
    const n1 = listed.find(
      (group) => group.kind === "entity" && group.entity.entityId === "w~n1",
    );
    const dead = listed.find(({ kind }) => kind === "none");
    if (
      answer === undefined ||
      n0?.kind !== "entity" ||
      n1 === undefined ||
      dead === undefined
    ) {
      throw new Error("Expected n0 (as its draft d1), n1 and (none) listed.");
    }
    const n0Live = {
      ...n0,
      entity: { entityId: "w~n0", label: "N0" },
    };
    const lawsWith = (
      groups: NonNullable<CountedAnswer["groups"]>,
      otherGroups?: CountedAnswer["otherGroups"],
    ) =>
      brokenTopGroupLaws(
        { ...answer, groups, ...(otherGroups ? { otherGroups } : {}) },
        expected,
        topGroupsHistory,
      ).map(({ law }) => law);
    const n1Omitted = { groups: 1, count: 1 };
    expect(lawsWith([n0, n0, dead], n1Omitted), "n0 twice").toEqual([
      "membership",
      "cutoff",
    ]);
    expect(
      lawsWith([n0, n0Live, dead], n1Omitted),
      "n0 by two editions",
    ).toEqual(["membership", "cutoff"]);
    expect(lawsWith([n0, n1, dead, dead]), "(none) twice").toEqual(["none"]);
  });
});

/**
 * Fixed, so every run checks the same histories; a failure prints its
 * shrunk history with this seed and a `path` that replays it directly.
 */
const generatedRuns = { seed: 2323, numRuns: 1000 };

describe("the paged count against the witness on generated histories", () => {
  test("breaks no law, and reaches every case", async () => {
    const reached = new Map<string, number>();
    await fc.assert(
      fc.asyncProperty(historyArbitrary, async (history) => {
        const checked = await checkHistory(history);
        expect(checked.broken).toEqual([]);
        for (const [name, hit] of Object.entries(
          reachedCases(history, checked),
        )) {
          reached.set(name, (reached.get(name) ?? 0) + Number(hit));
        }
      }),
      { ...generatedRuns, examples: [[cutoffTieHistory]] },
    );
    expect([...reached].filter(([, hits]) => hits === 0)).toEqual([]);
  });
});
