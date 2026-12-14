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
 * Limits: rows are those already delivered to the join. The fake graph pages
 * prefiltered rows, so it says nothing about how HASH matches selectors,
 * anchors endpoints or authorizes webs. Group slicing, refusal, incomplete
 * and cancellation are covered in `join-count.test.ts`.
 */
import { isDeepStrictEqual } from "node:util";

import { describe, expect, test } from "vitest";

import {
  type HashJoinEntity,
  type HashJoinGraph,
  type HashJoinSelector,
  hashEntityJoinCount,
  runHashEntityJoinCount,
} from "./join-count";

import type { HashEntityCountInput } from "./graph-reads";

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

/** What a join or a paged count answered, keyed as the witness keys it. */
type Observation = {
  readonly ofType: number;
  readonly count: number;
  readonly examples: readonly {
    readonly entityId: string;
    readonly label?: string;
  }[];
  readonly groups?: Readonly<Record<string, number>>;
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
  const entityGroups = (groups?: Readonly<Record<string, number>>) =>
    groups === undefined
      ? undefined
      : Object.fromEntries(
          Object.entries(groups).filter(([key]) => key !== none),
        );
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
    membership: [entityGroups(expected.groups), entityGroups(observed.groups)],
    none: [expected.groups?.[none], observed.groups?.[none]],
  };
  return laws.flatMap((law) => {
    const [want, got] = facts[law];
    return isDeepStrictEqual(want, got)
      ? []
      : [{ law, expected: want, actual: got }];
  });
};

/** The row-level join's answer. */
const joined = (
  query: Query,
  order: Order,
  world: World = joinWorld,
): Observation => {
  const result = hashEntityJoinCount(
    toInput(query),
    rowsFor({ entityTypes: ["Source"] }, order, world),
    new Map(
      (["A", "B"] as const).map((type) => [
        type,
        rowsFor({ entityTypes: [type] }, order, world),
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
          groups: Object.fromEntries(
            [...result.groups].map(([key, count]) => [key ?? none, count]),
          ),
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
const counted = async (query: Query, pageSize: number, world: World) => {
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
  return {
    ofType: result.ofType,
    count: result.count,
    examples: result.examples,
    ...(result.groups === undefined
      ? {}
      : {
          groups: Object.fromEntries(
            result.groups.map((group) => [
              group.kind === "none" ? none : group.entity.entityId,
              group.count,
            ]),
          ),
        }),
  } satisfies Observation;
};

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
      expect(
        brokenLaws(
          await counted(query, pageSize, joinWorld),
          expected,
          joinWorld,
        ),
      ).toEqual([]);
    },
  );
});

/**
 * The checker must reject each wrong answer under the law it breaks, and only
 * that law: one fact of a passing observation is corrupted at a time.
 */
describe("the checker against corrupted counts", () => {
  type Corruption = {
    readonly name: string;
    readonly law: Law;
    readonly corrupt: (observed: Observation) => Observation;
  };
  const corrupted = async (
    query: Query,
    world: World,
    hand: Expected,
    corruptions: readonly Corruption[],
  ) => {
    const expected = witness(query, "live first", world);
    expect(expected, "witness").toEqual(hand);
    const observed = await counted(query, 1, world);
    expect(brokenLaws(observed, expected, world), "baseline").toEqual([]);
    return corruptions.map(({ name, corrupt }) => ({
      name,
      laws: brokenLaws(corrupt(observed), expected, world).map(
        ({ law }) => law,
      ),
    }));
  };
  const lawsOf = (corruptions: readonly Corruption[]) =>
    corruptions.map(({ name, law }) => ({ name, laws: [law] }));

  test("groups of the partly dead pair: m1 once, (none) once", async () => {
    const withGroups =
      (groups: Record<string, number>) =>
      (observed: Observation): Observation => ({ ...observed, groups });
    const corruptions: readonly Corruption[] = [
      {
        name: "s3 counted under m1 once per walk",
        law: "membership",
        corrupt: withGroups({ "w~m1": 2, [none]: 1 }),
      },
      {
        name: "s3's dead branch adds a (none)",
        law: "none",
        corrupt: withGroups({ "w~m1": 1, [none]: 2 }),
      },
      {
        name: "s4's dead frontier dropped",
        law: "none",
        corrupt: withGroups({ "w~m1": 1 }),
      },
      {
        name: "s3 grouped under its dead branch's m3",
        law: "membership",
        corrupt: withGroups({ "w~m1": 1, "w~m3": 1, [none]: 1 }),
      },
      {
        name: "a source counted twice",
        law: "count",
        corrupt: (observed) => ({ ...observed, count: 3 }),
      },
    ];
    expect(
      await corrupted(
        { groupBy: "A> B> B<" },
        partlyDeadPair,
        {
          ofType: 2,
          count: 2,
          examples: ["w~s3", "w~s4"],
          groups: { "w~m1": 1, [none]: 1 },
        },
        corruptions,
      ),
    ).toEqual(lawsOf(corruptions));
  });

  test("s7's example: its draft d2, labelled as d2", async () => {
    // s7 is counted live and as d3 and d2; d1 doesn't match the counted read.
    const s7 =
      (example: Observation["examples"][number]) =>
      (observed: Observation): Observation => ({
        ...observed,
        examples: observed.examples.map((other) =>
          other.entityId === "w~s7~d2" ? example : other,
        ),
      });
    const corruptions: readonly Corruption[] = [
      {
        name: "d1's label on d2",
        law: "label",
        corrupt: s7({ entityId: "w~s7~d2", label: "S7 d1" }),
      },
      {
        name: "the live label on d2",
        law: "label",
        corrupt: s7({ entityId: "w~s7~d2", label: "S7" }),
      },
      {
        name: "no label on d2",
        law: "label",
        corrupt: s7({ entityId: "w~s7~d2" }),
      },
      {
        name: "the unmatched d1, labelled as itself",
        law: "edition",
        corrupt: s7({ entityId: "w~s7~d1", label: "S7 d1" }),
      },
      {
        name: "the live edition, labelled as itself",
        law: "edition",
        corrupt: s7({ entityId: "w~s7", label: "S7" }),
      },
    ];
    expect(
      await corrupted(
        { where: ["A>", "!A> B>"] },
        joinWorld,
        { ofType: 8, count: 2, examples: ["w~s4", "w~s7~d2"] },
        corruptions,
      ),
    ).toEqual(lawsOf(corruptions));
  });
});
