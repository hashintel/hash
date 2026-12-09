import { expect, test } from "vitest";

import { toPetrinautId } from "@hashintel/petrinaut-core";

import { generatedArcId } from "../petrinaut/net-element-ids";
import { netChangeLedgerEntries } from "./net-change-entries";

const pascal = (id: string) => `${id.charAt(0).toUpperCase()}${id.slice(1)}`;
const place = (id: string) => [
  "addPlace",
  {
    id,
    name: pascal(id),
    colorId: null,
    dynamicsEnabled: false,
    x: 0,
    y: 0,
    targetComponentId: null,
  },
];
const arc = (transitionId: string, placeId: string) => [
  "addArc",
  {
    transitionId,
    arcDirection: "input",
    placeId,
    weight: 1,
    targetComponentId: null,
  },
];
const transition = (
  id: string,
  inputArcs: { placeId: string }[] = [],
  outputArcs: { placeId: string }[] = [],
) => [
  "addTransition",
  {
    id,
    name: pascal(id),
    inputArcs: inputArcs.map(({ placeId }) => ({
      placeId,
      weight: 1,
      type: "standard",
    })),
    outputArcs: outputArcs.map(({ placeId }) => ({ placeId, weight: 1 })),
    lambdaType: "predicate",
    lambdaCode: "",
    transitionKernelCode: "",
    x: 0,
    y: 0,
    targetComponentId: null,
  },
];

const reflectionsOf = (
  changes: unknown[],
  netElements: string[][],
  outcomes?: Parameters<typeof netChangeLedgerEntries>[0]["outcomes"],
) =>
  netChangeLedgerEntries({
    input: {
      changes,
      reflections: netElements.map((ids, index) => ({
        text: `Reason ${index}.`,
        netElements: ids.map((id) => ({ id })),
      })),
    },
    ...(outcomes === undefined ? {} : { outcomes }),
  });

const addressesOf = (derived: ReturnType<typeof netChangeLedgerEntries>) => {
  if ("refusal" in derived) throw new Error(derived.refusal);
  return derived.entries.map(([route, payload]) =>
    route === "reflection/create" ? payload.netElements : route,
  );
};

test("a position names the element its change adds", () => {
  expect(addressesOf(reflectionsOf([place("queue")], [["$m0"]]))).toEqual([
    [{ id: toPetrinautId("queue") }],
  ]);
});

test("an arc's position names the ID Petrinaut generates from its endpoints", () => {
  expect(
    addressesOf(
      reflectionsOf(
        [place("queue"), transition("serve"), arc("serve", "queue")],
        [["$m2"]],
      ),
    ),
  ).toEqual([
    [
      {
        id: generatedArcId({
          transitionId: toPetrinautId("serve"),
          arcDirection: "input",
          placeId: toPetrinautId("queue"),
        }),
      },
    ],
  ]);
});

test("a transition added with its arcs names the transition and those arcs", () => {
  const serve = toPetrinautId("serve");
  expect(
    addressesOf(
      reflectionsOf(
        [transition("serve", [{ placeId: "queue" }], [{ placeId: "done" }])],
        [["$m0"]],
      ),
    ),
  ).toEqual([
    [
      { id: serve },
      {
        id: generatedArcId({
          transitionId: serve,
          arcDirection: "input",
          placeId: toPetrinautId("queue"),
        }),
      },
      {
        id: generatedArcId({
          transitionId: serve,
          arcDirection: "output",
          placeId: toPetrinautId("done"),
        }),
      },
    ],
  ]);
});

test("an ID that is not a position is recorded as written", () => {
  expect(
    addressesOf(reflectionsOf([place("queue")], [["$m0", "intake"]])),
  ).toEqual([[{ id: toPetrinautId("queue") }, { id: "intake" }]]);
});

test("a reflection naming two positions names both changes' elements, in order", () => {
  const derived = netChangeLedgerEntries({
    input: {
      changes: [place("queue"), place("buffer"), place("done")],
      reflections: [
        {
          text: "Queue and done.",
          netElements: [{ id: "$m2" }, { id: "$m0" }],
          claims: ["c4"],
          entities: ["e2"],
        },
      ],
    },
  });
  expect(derived).toEqual({
    entries: [
      [
        "reflection/create",
        {
          text: "Queue and done.",
          netElements: [
            { id: toPetrinautId("done") },
            { id: toPetrinautId("queue") },
          ],
          claims: ["c4"],
          entities: ["e2"],
        },
      ],
    ],
    notRecorded: [],
  });
});

test("a position past the call's changes refuses the call", () => {
  expect(
    reflectionsOf([place("queue"), place("buffer")], [["$m0"], ["$m2"]]),
  ).toEqual({
    code: "unknown-address",
    refusal:
      "Reflection 1 names $m2, but this call has 2 changes ($m0 to $m1).",
  });
});

test("an input a schema rejects is refused with invalid-input, not as an unknown address", () => {
  expect(
    netChangeLedgerEntries({
      input: {
        changes: [["addPlace", { id: "queue" }]],
        reflections: [{ text: "Why.", netElements: [{ id: "$m0" }] }],
      },
    }),
  ).toMatchObject({
    code: "invalid-input",
    refusal: expect.stringContaining(
      "The call's input is not one net_change takes",
    ) as unknown,
  });
});

test("a reflection naming a change that was not applied is not recorded, and says why", () => {
  const derived = reflectionsOf(
    [place("queue"), arc("serve", "queue"), place("done")],
    [["$m0"], ["$m1"], ["$m0", "$m2"]],
    [
      { status: "applied", title: "Added place queue" },
      { status: "failed", reason: "Unknown transition serve." },
      { status: "not-attempted" },
    ],
  );
  expect(addressesOf(derived)).toEqual([[{ id: toPetrinautId("queue") }]]);
  expect(derived).toMatchObject({
    notRecorded: [
      { reflection: 1, reason: "$m1 failed: Unknown transition serve." },
      { reflection: 2, reason: "$m2 was not attempted." },
    ],
  });
});

test("a change that left the document unchanged is not applied: a reflection naming it is not recorded, with Petrinaut's reason, and the others are", () => {
  const derived = reflectionsOf(
    [place("queue"), place("ghost"), place("done")],
    [["$m1"], ["$m0", "$m2"]],
    [
      { status: "applied", title: "Added place Queue" },
      {
        status: "unchanged",
        reason: "Updated place Ghost left the document unchanged.",
      },
      { status: "applied", title: "Added place Done" },
    ],
  );
  expect(addressesOf(derived)).toEqual([
    [{ id: toPetrinautId("queue") }, { id: toPetrinautId("done") }],
  ]);
  expect(derived).toMatchObject({
    notRecorded: [
      {
        reflection: 0,
        reason:
          "$m1 left the net unchanged: Updated place Ghost left the document unchanged.",
      },
    ],
  });
});

test("a reflection naming by its ID an element a change that was not applied targets is not recorded, as by its position", () => {
  const serveArc = generatedArcId({
    transitionId: toPetrinautId("serve"),
    arcDirection: "input",
    placeId: toPetrinautId("queue"),
  });
  const derived = reflectionsOf(
    [place("queue"), arc("serve", "queue"), place("done"), place("ghost")],
    [["queue"], ["done"], [serveArc], ["ghost"]],
    [
      { status: "applied", title: "Added place Queue" },
      { status: "failed", reason: "Unknown transition serve." },
      { status: "not-attempted" },
      { status: "not-attempted" },
    ],
  );
  expect(addressesOf(derived)).toEqual([[{ id: "queue" }]]);
  expect(derived).toMatchObject({
    notRecorded: [
      {
        reflection: 1,
        reason: "done is a target of $m2, which was not attempted.",
      },
      {
        reflection: 2,
        reason: `${serveArc} is a target of $m1, which failed: Unknown transition serve.`,
      },
      {
        reflection: 3,
        reason: "ghost is a target of $m3, which was not attempted.",
      },
    ],
  });
});

test("a reflection naming by its stored ID an element an unchanged change targets is not recorded", () => {
  expect(
    reflectionsOf(
      [place("queue")],
      [[toPetrinautId("queue")]],
      [
        {
          status: "unchanged",
          reason: "Added place Queue left the document unchanged.",
        },
      ],
    ),
  ).toMatchObject({
    entries: [],
    notRecorded: [
      {
        reflection: 0,
        reason: `${toPetrinautId("queue")} is a target of $m0, which left the net unchanged: Added place Queue left the document unchanged.`,
      },
    ],
  });
});

test("a plain ID that no change of the call targets is recorded as written, whatever the outcomes", () => {
  expect(
    addressesOf(
      reflectionsOf(
        [place("queue")],
        [["intake"]],
        [{ status: "failed", reason: "No." }],
      ),
    ),
  ).toEqual([[{ id: "intake" }]]);
});

test("a recorded input and the input a call ran with derive alike", () => {
  const raw = {
    changes: [place("queue"), arc("serve", "queue")],
    reflections: [{ text: "Why.", netElements: [{ id: "$m1" }] }],
  };
  const first = netChangeLedgerEntries({ input: raw });
  if ("refusal" in first) throw new Error(first.refusal);
  const ran = {
    changes: (raw.changes as [string, Record<string, unknown>][]).map(
      ([name, input]) => [
        name,
        Object.fromEntries(
          Object.entries(input).map(([key, value]) => [
            key,
            typeof value === "string" && (key === "id" || key.endsWith("Id"))
              ? toPetrinautId(value)
              : value,
          ]),
        ),
      ],
    ),
    reflections: raw.reflections,
  };
  expect(netChangeLedgerEntries({ input: ran })).toEqual(first);
});
