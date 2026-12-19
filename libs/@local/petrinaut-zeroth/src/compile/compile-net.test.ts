import { expect, test } from "vitest";

import { normalizeSDCPN, type SDCPNInput } from "@hashintel/petrinaut-core";
import { sirMassActionModel } from "@hashintel/petrinaut-core/examples";

import { compileNetToZeroth } from "./compile-net";

const compile = (net: SDCPNInput) => compileNetToZeroth(normalizeSDCPN(net));

const place = (
  id: string,
  name: string,
  rest: Partial<SDCPNInput["places"][number]> = {},
): SDCPNInput["places"][number] => ({ id, name, x: 0, y: 0, ...rest });

/** A timed transition with a rate of 1, to hang arcs on. */
const timed = (
  id: string,
  name: string,
  arcs: Pick<SDCPNInput["transitions"][number], "inputArcs" | "outputArcs">,
  lambdaCode = "return 1;",
): SDCPNInput["transitions"][number] => ({
  id,
  name,
  lambdaType: "stochastic",
  lambdaCode,
  x: 0,
  y: 0,
  ...arcs,
});

test("a mass-action net is written whole, from its first scenario", () => {
  const file = compileNetToZeroth(sirMassActionModel.petriNetDefinition);

  expect(file.issues).toEqual([]);
  expect(file.name).toBe("net.py");
  expect(file.text)
    .toBe(`# Written by Petrinaut for Zeroth's net library, reactor.petri.
# Starts from the scenario Outbreak.

from reactor import Module as compose
from reactor import Var
from reactor.petri import Arc, Place, Transition
from reactor.real import Real

beta = 0.003
gamma = 0.1

susceptible_to_infection = Arc("consumption")
infected_to_infection = Arc("consumption")
infection_to_infected = Arc("production", 2)
infected_to_recovery = Arc("consumption")
recovery_to_recovered = Arc("production")

susceptible = Place(
    95,
    outputs=[susceptible_to_infection],
    count=Var(Real([1, 1])),
    name="Susceptible",
)
infected = Place(
    5,
    inputs=[infection_to_infected],
    outputs=[infected_to_infection, infected_to_recovery],
    count=Var(Real([1, 1])),
    name="Infected",
)
recovered = Place(0, inputs=[recovery_to_recovered], name="Recovered")

infection = Transition(
    beta,
    inputs=[susceptible_to_infection, infected_to_infection],
    outputs=[infection_to_infected],
    scale=[susceptible, infected],
    name="Infection",
)
recovery = Transition(
    gamma,
    inputs=[infected_to_recovery],
    outputs=[recovery_to_recovered],
    scale=[infected],
    name="Recovery",
)

net = compose(infection, recovery, susceptible, infected, recovered)
`);
});

test("every arc kind is written with its weight, and a real count only where a rate reads it", () => {
  const { text, issues } = compile({
    places: [place("queue", "Queue"), place("done", "Done")],
    transitions: [
      timed("arrive", "Arrive", {
        inputArcs: [],
        outputArcs: [{ placeId: "queue" }],
      }),
      timed(
        "serve",
        "Serve",
        {
          inputArcs: [
            { placeId: "queue", weight: 2 },
            { placeId: "done", type: "inhibitor", weight: 3 },
          ],
          outputArcs: [{ placeId: "done" }],
        },
        "return input.Queue.count;",
      ),
      timed("watch", "Watch", {
        inputArcs: [{ placeId: "done", type: "read" }],
        outputArcs: [{ placeId: "queue" }],
      }),
    ],
  });

  expect(issues).toEqual([]);
  expect(text).toContain('queue_to_serve = Arc("consumption", 2)');
  expect(text).toContain('done_inhibits_serve = Arc("inhibitor", 3)');
  expect(text).toContain('done_enables_watch = Arc("enabling")');
  expect(text).toContain('watch_to_queue = Arc("production")');
  expect(text).toContain('count=Var(Real([1, 1])),\n    name="Queue"');
  expect(text).not.toContain('count=Var(Real([1, 1])),\n    name="Done"');
  expect(text).toContain("scale=[queue]");
  expect(text).toContain("net = compose(arrive, serve, watch, queue, done)");
});

test("without a scenario the places start empty and the parameters take their defaults", () => {
  const { text } = compile({
    places: [place("queue", "Queue")],
    transitions: [
      timed(
        "arrive",
        "Arrive",
        { inputArcs: [], outputArcs: [{ placeId: "queue" }] },
        "return (parameters.rate + 1) / 4;",
      ),
    ],
    parameters: [
      { id: "rate", name: "rate", type: "real", defaultValue: "1.5" },
    ],
  });

  expect(text).toContain(
    "# Starts from every place empty, and the parameters' default values.",
  );
  expect(text).toContain("rate = 1.5");
  expect(text).toContain(
    'arrive = Transition((rate + 1) / 4, outputs=[arrive_to_queue], name="Arrive")',
  );
  expect(text).toContain(
    'queue = Place(0, inputs=[arrive_to_queue], name="Queue")',
  );
});

test("what has no Zeroth form is left out, listed in the issues, and marked in the file where it would stand", () => {
  const { text, issues } = compile({
    places: [
      place("queue", "Queue"),
      place("done", "Done", { capacity: 3 }),
      place("parts", "Parts", { colorId: "part" }),
      place("alone", "Alone"),
    ],
    types: [
      {
        id: "part",
        name: "Part",
        iconSlug: "circle",
        displayColor: "#000000",
        elements: [{ id: "size", name: "size", type: "real" }],
      },
    ],
    transitions: [
      timed("move", "Move", {
        inputArcs: [{ placeId: "queue" }],
        outputArcs: [{ placeId: "done" }],
      }),
      {
        ...timed("check", "Check", {
          inputArcs: [{ placeId: "done", type: "read" }],
          outputArcs: [],
        }),
        lambdaType: "predicate",
        lambdaCode: "return true;",
      },
      timed("pack", "Pack", {
        inputArcs: [{ placeId: "parts" }],
        outputArcs: [],
      }),
      timed("idle", "Idle", { inputArcs: [], outputArcs: [] }),
      timed(
        "square",
        "Square",
        { inputArcs: [{ placeId: "queue" }], outputArcs: [] },
        "return input.Queue.count * input.Queue.count;",
      ),
      timed(
        "sum",
        "Sum",
        { inputArcs: [{ placeId: "queue" }], outputArcs: [] },
        "return 1 + input.Queue.count;",
      ),
      timed(
        "root",
        "Root",
        { inputArcs: [{ placeId: "queue" }], outputArcs: [] },
        "return Math.sqrt(input.Queue.count);",
      ),
      timed(
        "never",
        "Never",
        { inputArcs: [{ placeId: "queue" }], outputArcs: [] },
        "return 0;",
      ),
    ],
  });

  expect(
    Object.fromEntries(issues.map((issue) => [issue.subject, issue.message])),
  ).toEqual({
    "Place Parts":
      "It holds coloured tokens, and Zeroth's net library has places of plain tokens only.",
    "Place Done":
      "Its capacity of 3 is not carried over: the place in the file takes any number of tokens.",
    "Transition Check":
      "It fires on a condition, and Zeroth's net library has timed transitions with a rate only.",
    "Transition Pack":
      "It is connected to the place Parts, which is not in the file.",
    "Transition Idle":
      "It has no arcs, and a Zeroth transition needs at least one.",
    "Transition Square":
      "Its rate multiplies by the count of Queue more than once, and Zeroth scales a rate by each place once.",
    "Transition Sum":
      "Its rate adds or subtracts a token count, and Zeroth takes a constant times token counts.",
    "Transition Root":
      "Its rate is not a constant times token counts, the one form Zeroth takes.",
    "Transition Never":
      "Its rate has the constant 0, and Zeroth takes a positive number.",
    "Place Alone":
      "No transition of the file is connected to it, and a Zeroth place needs at least one arc.",
  });
  expect(text).toContain(
    "# The comments below mark 10 parts of the net that the file leaves out or changes.",
  );
  expect(text).not.toContain("# Not in this file:");
  // The places stand in the net's order, each with its comment.
  expect(text).toContain(
    [
      'queue = Place(0, outputs=[queue_to_move], name="Queue")',
      "# Place Done. Its capacity of 3 is not carried over: the place in the file takes any number of tokens.",
      'done = Place(0, inputs=[move_to_done], name="Done")',
      "# Not written: Place Parts. It holds coloured tokens, and Zeroth's net library has places of plain tokens only.",
      "# Not written: Place Alone. No transition of the file is connected to it, and a Zeroth place needs at least one arc.",
    ].join("\n"),
  );
  expect(text).toContain(
    [
      'move = Transition(1, inputs=[queue_to_move], outputs=[move_to_done], name="Move")',
      "# Not written: Transition Check. It fires on a condition, and Zeroth's net library has timed transitions with a rate only.",
      "# Not written: Transition Pack. It is connected to the place Parts, which is not in the file.",
    ].join("\n"),
  );
  expect(text).toContain("net = compose(move, queue, done)");
});

test("a new place and a new transition show in the file before they have a Zeroth form", () => {
  const before = compile({
    places: [place("queue", "Queue")],
    transitions: [
      timed("leave", "Leave", {
        inputArcs: [{ placeId: "queue" }],
        outputArcs: [],
      }),
    ],
  });
  const after = compile({
    places: [place("queue", "Queue"), place("place1", "Place1")],
    transitions: [
      timed("leave", "Leave", {
        inputArcs: [{ placeId: "queue" }],
        outputArcs: [],
      }),
      {
        ...timed("transition1", "Transition1", {
          inputArcs: [],
          outputArcs: [{ placeId: "place1" }],
        }),
        lambdaType: "predicate",
        lambdaCode: "return true;",
      },
    ],
  });

  expect(before.text).not.toContain("Not written");
  expect(after.text).toContain(
    'queue = Place(0, outputs=[queue_to_leave], name="Queue")\n# Not written: Place Place1.',
  );
  expect(after.text).toContain(
    'name="Leave")\n# Not written: Transition Transition1. It fires on a condition',
  );
});

test("a net with nothing to write is a file of comments", () => {
  const { text, issues } = compile({ places: [], transitions: [] });

  expect(issues).toEqual([]);
  expect(text).not.toContain("import");
  expect(text).toContain("# Nothing of the net has a Zeroth form yet");
});

test("a net with nothing to write still marks each of its nodes", () => {
  const { text } = compile({
    places: [place("alone", "Alone")],
    transitions: [],
  });

  expect(text).toContain(
    "# Nothing of the net has a Zeroth form yet: a net needs a timed transition whose rate is a constant times token counts.\n\n# Not written: Place Alone.",
  );
});

test("a name Python refuses, or one the file takes itself, is changed", () => {
  const { text } = compile({
    places: [place("a", "Class"), place("b", "Net")],
    transitions: [
      timed("t", "Move", {
        inputArcs: [{ placeId: "a" }],
        outputArcs: [{ placeId: "b" }],
      }),
    ],
  });

  expect(text).toContain(
    'class_ = Place(0, outputs=[class__to_move], name="Class")',
  );
  expect(text).toContain(
    'net_2 = Place(0, inputs=[move_to_net_2], name="Net")',
  );
  expect(text).toContain("net = compose(move, class_, net_2)");
});
