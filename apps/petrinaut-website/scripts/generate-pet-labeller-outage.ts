import { writeFile } from "node:fs/promises";

import { parseSDCPNFile } from "@hashintel/petrinaut-core";

import { cellScene } from "./generate-pet-labeller-outage/cell-scene.ts";

// A pitch advances all four FIFO queues together. Negative admission stamps
// represent the work already on the line when the example starts.
const queues = { Outfeed: 56, Transport: 87, Buffer: 120, Delivery: 73 };
const initial: string[] = [];
let newest = 0;
for (const [name, count] of Object.entries(queues)) {
  const tokens = Array.from(
    { length: count },
    (_, index) => `{entered:${newest - count + 1 + index}}`,
  );
  initial.push(`${name}: [${tokens.join(", ")}]`);
  newest -= count;
}

const arc = (
  place: string,
  type: "standard" | "read" | "inhibitor" = "standard",
) => ({ place, type, weight: 1 });
const read = (place: string) => arc(place, "read");
const empty = (place: string) => arc(place, "inhibitor");
const transition = (
  name: string,
  x: number,
  y: number,
  inputArcs: ReturnType<typeof arc>[],
  outputs: Record<string, number>,
  lambdaCode = "return true;",
  transitionKernelCode = "",
) => ({
  name,
  x,
  y,
  inputArcs,
  outputArcs: Object.entries(outputs).map(([place, weight]) => ({
    place,
    weight,
  })),
  lambdaType: "predicate",
  lambdaCode,
  transitionKernelCode,
});

// Outputs become visible on the next solver step. Measure that interval once
// before the first pitch. Compare cumulative production on either side of the
// next tick, so an off-grid pitch is counted exactly once, including misses.
const interval = `const before = input.Clock[0].seconds;
const now = before + input.Clock[0].step;
const trip = 18;
const repair = trip + parameters.outageSeconds;
const eps = 0.00000001;`;
const pulse = (origin: string, rate: string) =>
  `Math.floor((now - ${origin}) * ${rate} / 3600 + eps) > Math.floor((before - ${origin}) * ${rate} / 3600 + eps)`;
const feed = (origin: string) => pulse(origin, "parameters.inflowBph");
const stopped = `now > trip + eps && now <= repair + eps && ${feed("trip")}`;
const clock = read("Clock");
const transitions = [
  transition(
    "Prime",
    0,
    0,
    [empty("Clock"), empty("Done")],
    { Clock: 1, Running: 1, Space: 680, Table: 120, Serial: 1, ...queues },
    "return true;",
    `return {Clock: [{seconds:0, step:0}], ${initial.join(",\n")}};`,
  ),
  transition(
    "MeasureStep",
    240,
    0,
    [arc("Clock")],
    { Clock: 1 },
    "return input.Clock[0].step === 0;",
    "return {Clock: [{seconds:input.Clock[0].seconds, step:input.Clock[0].seconds}]};",
  ),
  transition(
    "Trip",
    720,
    0,
    [clock, arc("Running")],
    { Stopped: 1 },
    "return input.Clock[0].seconds >= 18 - 1e-8;",
  ),
  transition(
    "Repair",
    1200,
    0,
    [clock, arc("Stopped")],
    { Online: 1 },
    "return input.Clock[0].seconds >= 18 + parameters.outageSeconds - 1e-8;",
  ),
  transition(
    "Finish",
    1680,
    0,
    [arc("Clock")],
    { Done: 1 },
    "return input.Clock[0].seconds >= 342 + parameters.outageSeconds - 1e-8;",
  ),
];

// Keep timed predicates on the single clock, not on every combination of
// bottles. Read each permit before consuming it, in transition order. During
// catch-up, Index and Drain may each take one distinct head in the same tick.
const cycles = [
  {
    name: "Index",
    guard: `now <= trip + eps ? ${feed("0")} : now > repair + eps && ${feed("repair")}`,
    inputs: [],
    outputs: { Made: 1, Sent: 1 },
  },
  {
    name: "Accumulate",
    guard: stopped,
    inputs: [arc("Space")],
    outputs: { Made: 1, Table: 1, Backlog: 1 },
  },
  {
    name: "Drain",
    guard: `now > repair + eps && ${pulse("repair", "(32000 - parameters.inflowBph)")}`,
    inputs: [arc("Table"), arc("Backlog")],
    outputs: { Sent: 1, Space: 1 },
  },
  {
    name: "Miss",
    guard: stopped,
    inputs: [empty("Space")],
    outputs: { Missed: 1 },
  },
] as const;

for (const [index, cycle] of cycles.entries()) {
  const { name, guard, inputs, outputs } = cycle;
  const permit = `${name}Due`;
  const y = 600 + index * 400;
  const checks = inputs.map((input) =>
    input.type === "inhibitor" ? input : read(input.place),
  );
  transitions.push(
    transition(
      `Schedule${name}`,
      0,
      y,
      [clock, ...checks],
      { [permit]: 1 },
      `${interval}\nreturn ${guard};`,
    ),
  );
  const route = (from: string, to: string, x: number) =>
    transition(
      `${name}${to}`,
      x,
      y,
      [read(permit), arc(from)],
      { [to]: 1 },
      "return true;",
      `return {${to}: [{id:input.${from}[0].id, entered:input.${from}[0].entered}]};`,
    );
  if (name === "Index" || name === "Accumulate") {
    transitions.push(
      transition(
        `${name}Outfeed`,
        480,
        y,
        [read(permit), read("Serial")],
        { Outfeed: 1, Serial: 1 },
        "return true;",
        "return {Outfeed: [{entered:input.Serial.count}]};",
      ),
      route("Outfeed", "Transport", 720),
      route("Transport", "Buffer", 960),
    );
  }
  if (name === "Index" || name === "Drain") {
    transitions.push(
      route("Buffer", "Delivery", 1200),
      transition(`${name}Leave`, 1440, y, [read(permit), arc("Delivery")], {}),
    );
  }
  transitions.push(
    transition(name, 1680, y, [arc(permit), ...inputs], outputs),
  );
}

const place = (name: string, x: number, y: number) => ({
  name,
  x,
  y,
  dynamicsEnabled: false,
});
const model = {
  version: 1,
  meta: { generator: "Petrinaut" },
  title: "PET Labeller Outage",
  description:
    "An illustrative accepted-only line. The labeller stops after 18 s. Watch the 800-position table fill, block the filler and drain at 32,000 bottles/h. Use a fixed 10, 20 or 50 ms step, 21,600–24,000 bottles/h and a 1–120 s stop.",
  parameters: [
    {
      name: "outageSeconds",
      title: "Labeller stop (1–120 seconds)",
      type: "integer",
      defaultValue: "120",
    },
    {
      name: "inflowBph",
      title: "Filler rate (21,600–24,000 bottles/hour)",
      type: "integer",
      defaultValue: "24000",
    },
  ],
  types: [
    {
      name: "Timer",
      iconSlug: "square",
      displayColor: "#437877",
      elements: [
        { name: "seconds", type: "real" },
        { name: "step", type: "real" },
      ],
    },
    {
      name: "Bottle",
      iconSlug: "square",
      displayColor: "#437877",
      elements: [
        { name: "id", type: "uuid" },
        { name: "entered", type: "integer" },
      ],
    },
  ],
  differentialEquations: [
    {
      name: "Time",
      type: "Timer",
      arity: 1,
      code: "return {seconds:1, step:0};",
    },
  ],
  places: [
    {
      ...place("Clock", 240, 200),
      type: "Timer",
      dynamicsEnabled: true,
      dynamics: [{ equation: "Time" }],
    },
    ...["Running", "Stopped", "Online", "Done"].map((name, index) =>
      place(name, 480 + index * 480, 200),
    ),
    ...cycles.map(({ name }, index) =>
      place(`${name}Due`, 240, 600 + index * 400),
    ),
    ...Object.keys(queues).map((name, index) => ({
      ...place(name, 600 + index * 240, 800),
      type: "Bottle",
    })),
    ...["Serial", "Made", "Sent", "Space", "Table", "Backlog", "Missed"].map(
      (name, index) => place(name, 1920, 400 + index * 240),
    ),
  ],
  transitions,
  metrics: [],
  scenarios: [
    {
      name: "Startup",
      title: "Start empty",
      scenarioParameters: [],
      parameterOverrides: {},
      initialState: {
        type: "adhoc",
        content: { variables: [], netParameters: [], places: {} },
      },
    },
  ],
  visualizers: [
    {
      name: "Cell",
      title: "PET production cell",
      plugin: "hash.animated-scene",
      code: cellScene,
    },
  ],
};
const parsed = parseSDCPNFile(model);
if (!parsed.ok) throw new Error(parsed.error);
await writeFile(
  new URL("../src/examples/models/pet-labeller-outage.json", import.meta.url),
  `${JSON.stringify(model, null, 2)}\n`,
);
