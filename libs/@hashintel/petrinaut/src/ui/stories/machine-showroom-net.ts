import type {
  AdHocPlaceState,
  Scenario,
  SDCPN,
} from "@hashintel/petrinaut-core";

/**
 * The Machine Showroom: a mixing tank that feeds a six-head filler, in a
 * timed net with no dynamics.
 *
 * Empty bottles arrive on the infeed and index under the heads. The heads
 * come down on a full row and fill it in six pours, each a dose out of the
 * tank, then the row leaves on the outfeed. The tank mixes a new batch when
 * it runs low.
 *
 * Its visualizer is drawn by the Animated 3D scene plugin
 * (`plugins/optional/animated-scene-plugin.ts`), and every machine in it is a
 * model file. The filler is one file for each kind of part the net moves,
 * since a scene places a whole file and cannot reach a part inside one. Each
 * file has its part's pivot at its origin.
 */

/**
 * Where the file of each model the scene draws is: the mixing tank and the
 * strip that shows how full it is, then the filler. Its frame, its belt and
 * its two guards stand still. One filling head, one bottle and what is in a
 * full one are each drawn as often as the net has them.
 */
export type MachineShowroomModels = {
  tank: string;
  level: string;
  frame: string;
  belt: string;
  guardLeft: string;
  guardRight: string;
  head: string;
  bottle: string;
  fill: string;
};

const placeIds = {
  tank: "e9f469e7-8edd-486c-b6a3-3913567a4b9b",
  infeed: "1d3e6b2d-fa64-41eb-9f8e-cac67cf28a8b",
  atHeads: "74e087fc-f3b7-4fad-b6c0-4b9cdc6bbbcd",
  dosing: "bf86c4f0-428f-4a56-89f6-2dd0ab84cad9",
  filled: "b0935b3e-da6e-4594-8c67-aaa9f7d18f48",
  outfeed: "b83456fe-6168-4fc9-8103-3ad3508963f2",
  takenHeads: "0d62a9dc-7738-4694-b1d9-b62c1a4cca82",
  poured: "79a9f3d0-eb20-4564-ade6-cec47f0ac767",
} as const;

const bottleTypeId = "7425a5b2-08dc-4382-b1b2-bdf35a2c1a43";

/** How many bottles stand under the heads, and are dosed together. */
const headCount = 6;
/** What the tank holds when its level strip is full, in doses of one bottle. */
const tankCapacity = 24;
/** How many pours fill a row of bottles. Each takes one dose from the tank. */
const poursPerRow = headCount;

/** The column and the row of a node on the canvas, in the editor's grid. */
const at = (column: number, row: number) => ({ x: column * 240, y: row * 75 });

/** A kernel that moves `count` bottles of `from` to `to`, in their order. */
const carry = (from: string, to: string, count = 1): string =>
  `return {
  ${to}: [
${Array.from({ length: count }, (_, index) => `    { id: input.${from}[${index}].id },`).join("\n")}
  ],
};`;

/**
 * The scene. Every machine is a `<model>`; the boxes are the floor. The
 * filler stands on the origin, and each part where the files' generator
 * reports it, in metres.
 */
const sceneCode = (
  models: MachineShowroomModels,
): string => `// A mixing tank and a six-head filler, drawn from model files. Nothing is
// written in the scene: the tank's level strip is as tall as the tank is
// full, the heads come down while they dose, what is in a bottle rises with
// each pour, and each bottle is drawn with its token's id as its key, so it
// travels along the belt as the net moves it.

const tankX = -3.5;
const tankZ = -0.3;

// The belt's centre line, the step from one bottle to the next, and the
// height of the belt's deck.
const line = 0.28;
const pitch = 0.16;
const deck = 0.86;
// Where the belt's covers end. A bottle comes into the scene and leaves it there.
const beltEnd = 1.6;

const dosing = places.Dosing.count > 0;
const level = places.Tank.count / ${tankCapacity};
const poured = places.Poured.count / ${poursPerRow};

// Where the bottles of each place stand: the first one, and how full they
// are. The next one of a place stands one step upstream.
const stations = [
  { bottles: places.Infeed.tokens, x: -1.17, fill: 0 },
  { bottles: places.AtHeads.tokens, x: 0.4 - pitch * places.Filled.count, fill: 0 },
  { bottles: places.Dosing.tokens, x: 0.4, fill: poured },
  { bottles: places.Filled.tokens, x: 0.4, fill: 1 },
  { bottles: places.Outfeed.tokens, x: 1.21, fill: 1 },
];

return (
  <Animated.Scene
    navigation="orbit"
    models={{
${Object.entries(models)
  .map(([name, url]) => `      ${name}: ${JSON.stringify(url)},`)
  .join("\n")}
    }}
  >
    {/* The hall's floor, and a pad under each machine. The view is fitted to
        what has no key, so the key on the floor keeps it on the machines. */}
    <box key="floor" position={[-1.1, -0.05, 0]} size={[200, 0.1, 200]} color="#eef0f1" />
    <box position={[0, 0.006, 0.03]} size={[4, 0.012, 1.9]} color="#8d9499" />
    <box position={[tankX, 0.006, tankZ + 0.08]} size={[2.3, 0.012, 2]} color="#8d9499" />

    {/* The mixing tank. Its level strip is a file of its own, scaled from its foot. */}
    <model name="tank" position={[tankX, 0, tankZ]} />
    {places.Tank.count > 0 && (
      <model
        key="tank-level"
        name="level"
        position={[tankX, 0.68, tankZ + 0.743]}
        scale={[1, level, 1]}
        move={{ duration: 0.4, on: { MixBatch: { duration: 2 } } }}
        enter={{ scale: [1, 0.001, 1], duration: 2 }}
        exit={{ scale: [1, 0.001, 1], duration: 0.4 }}
      />
    )}

    {/* The filler: what stands still, then the six heads. */}
    <model name="frame" />
    <model name="belt" position={[0, 0.852, line]} />
    <model name="guardLeft" position={[-0.59, 1.13, 0.618]} />
    <model name="guardRight" position={[0.59, 1.13, 0.618]} />
    {[0, 1, 2, 3, 4, 5].map((head) => (
      <model
        key={"head-" + head}
        name="head"
        position={[-0.4 + head * pitch, dosing ? 1.059 : 1.139, line]}
        move={{ duration: 0.35 }}
      />
    ))}

    {/* The bottles. One element draws them all, from the table above. What is
        in a bottle is a file of its own, scaled from its foot, and has no key:
        it is held by its bottle, so the two travel as one. Use the same ease
        for fresh and interrupted moves so a trailing bottle cannot start
        faster. At the shared ends of the belt, several bottles can appear
        or disappear in one frame, so they start and finish at zero size. */}
    {stations.map((station) =>
      station.bottles.map((bottle, index) => (
        <group
          key={bottle.id}
          position={[station.x - index * pitch, deck, line]}
          move={{ duration: 0.4, ease: "out" }}
          enter={{ position: [-beltEnd, deck, line], scale: [0, 0, 0], duration: 0.4, ease: "out" }}
          exit={{ position: [beltEnd, deck, line], scale: [0, 0, 0], duration: 0.4, ease: "out" }}
        >
          <model name="bottle" />
          {station.fill > 0 && (
            <model name="fill" position={[0, 0.008, 0]} scale={[1, station.fill, 1]} />
          )}
        </group>
      )),
    )}
  </Animated.Scene>
);
`;

/** The tokens a place of bottles starts with: one row for each, its id. */
const bottles = (...ids: string[]): AdHocPlaceState => ({
  kind: "coloured",
  variables: [],
  rows: ids.map((id) => ({
    kind: "fixed",
    cells: [{ expression: JSON.stringify(id), optimize: null }],
  })),
  sharedColumns: {},
});

const count = (tokens: number): AdHocPlaceState => ({
  kind: "uncoloured",
  count: { expression: String(tokens), optimize: null },
});

const lineRunning: Scenario = {
  id: "7bd6d806-9dd4-42ae-b411-93855e529e1f",
  name: "LineRunning",
  title: "Line running",
  description:
    "Starts with six empty bottles under the heads, three more on the infeed and the tank three quarters full, so the first firing brings the heads down.",
  scenarioParameters: [],
  parameterOverrides: {},
  initialState: {
    type: "adhoc",
    content: {
      variables: [],
      netParameters: [],
      places: {
        [placeIds.tank]: count(18),
        [placeIds.takenHeads]: count(headCount),
        [placeIds.atHeads]: bottles(
          "bf407134-e157-41f0-91ec-df4f0653f7f2",
          "27e89620-958e-4842-b6ef-f2c56cecace0",
          "ae36376e-13e7-4800-b236-80aa08d4efed",
          "c3efd85a-131f-4ed5-a03e-60353c157667",
          "51e68c62-0fb6-4026-ad5f-5d6eeb1bfd82",
          "8907c992-203f-4b2e-9388-b14241f06b62",
        ),
        [placeIds.infeed]: bottles(
          "58f3dfc7-435a-460e-86c0-51ae1db5b664",
          "1ab2a2f0-aa95-409c-b1b8-78620f795073",
          "31a1dd7c-00d7-4e84-b265-23ef7ce4bc66",
        ),
      },
    },
  },
};

export const machineShowroomNet = (models: MachineShowroomModels): SDCPN => ({
  description:
    "A mixing tank that feeds a six-head filler, in simulated time. Bottles arrive on the infeed and index under the heads; six of them are filled together from the tank, in six pours, then leave on the outfeed. The tank mixes a new batch when it runs low. Each bottle keeps its `id` from one place to the next, which the visualizer uses to move it along the belt.",
  places: [
    {
      id: placeIds.tank,
      name: "Tank",
      description:
        "What the mixing tank holds, in doses of one bottle. Its level strip is this count.",
      colorId: null,
      dynamicsEnabled: false,
      capacity: tankCapacity,
      showAsInitialState: true,
      ...at(3, -4),
    },
    {
      id: placeIds.infeed,
      name: "Infeed",
      description: "Empty bottles on the belt, upstream of the filler.",
      colorId: bottleTypeId,
      dynamicsEnabled: false,
      capacity: 3,
      ...at(1, 0),
    },
    {
      id: placeIds.atHeads,
      name: "AtHeads",
      description: "Empty bottles under the heads, waiting for a full row.",
      colorId: bottleTypeId,
      dynamicsEnabled: false,
      capacity: headCount,
      ...at(3, 0),
    },
    {
      id: placeIds.dosing,
      name: "Dosing",
      description: "The row of bottles the heads are down on.",
      colorId: bottleTypeId,
      dynamicsEnabled: false,
      capacity: headCount,
      ...at(5, 0),
    },
    {
      id: placeIds.filled,
      name: "Filled",
      description: "Filled bottles still under the raised heads.",
      colorId: bottleTypeId,
      dynamicsEnabled: false,
      capacity: headCount,
      ...at(7, 0),
    },
    {
      id: placeIds.outfeed,
      name: "Outfeed",
      description: "Filled bottles on the belt, downstream of the filler.",
      colorId: bottleTypeId,
      dynamicsEnabled: false,
      capacity: 3,
      ...at(9, 0),
    },
    {
      id: placeIds.poured,
      name: "Poured",
      description:
        "The pours the row under the heads has had. Six of them fill it.",
      colorId: null,
      dynamicsEnabled: false,
      capacity: poursPerRow,
      ...at(5, -2),
    },
    {
      id: placeIds.takenHeads,
      name: "TakenHeads",
      description:
        "The positions under the heads that a bottle stands on, empty or filled. A bottle indexes in only while one is free.",
      colorId: null,
      dynamicsEnabled: false,
      capacity: headCount,
      ...at(5, 4),
    },
  ],
  transitions: [
    {
      id: "d46850f2-65ec-4714-bcec-f4bd0bbc334a",
      name: "MixBatch",
      description:
        "The tank mixes a new batch once it holds less than a row of bottles takes.",
      inputArcs: [
        { placeId: placeIds.tank, weight: headCount, type: "inhibitor" },
      ],
      outputArcs: [
        { placeId: placeIds.tank, weight: tankCapacity - headCount },
      ],
      lambdaType: "stochastic",
      lambdaCode: "return parameters.mix_rate;",
      transitionKernelCode: "",
      ...at(1, -4),
    },
    {
      id: "387d6ffc-61ca-4419-be90-c8ec432901a1",
      name: "Feed",
      description: "An empty bottle arrives on the infeed, with a new id.",
      inputArcs: [],
      outputArcs: [{ placeId: placeIds.infeed, weight: 1 }],
      lambdaType: "stochastic",
      lambdaCode: "return parameters.feed_rate;",
      transitionKernelCode: `// The id is left out, so the bottle gets a new one.
return {
  Infeed: [{}],
};`,
      ...at(0, 0),
    },
    {
      id: "ee2b6291-a637-416f-9265-9a95450155c7",
      name: "Index",
      description: "The belt brings the next bottle under a free head.",
      inputArcs: [{ placeId: placeIds.infeed, weight: 1, type: "standard" }],
      outputArcs: [
        { placeId: placeIds.atHeads, weight: 1 },
        { placeId: placeIds.takenHeads, weight: 1 },
      ],
      lambdaType: "stochastic",
      lambdaCode: "return 4;",
      transitionKernelCode: carry("Infeed", "AtHeads"),
      ...at(2, 0),
    },
    {
      id: "4908d528-bc9a-40d3-8e8e-95325758cc2b",
      name: "Dose",
      description: "The heads come down on a full row of bottles.",
      inputArcs: [
        { placeId: placeIds.atHeads, weight: headCount, type: "standard" },
      ],
      outputArcs: [{ placeId: placeIds.dosing, weight: headCount }],
      lambdaType: "stochastic",
      lambdaCode: "return 3;",
      transitionKernelCode: carry("AtHeads", "Dosing", headCount),
      ...at(4, 0),
    },
    {
      id: "93799a34-b388-45d5-b564-21fd2f079091",
      name: "Pour",
      description:
        "The heads pour a sixth of a dose into each bottle of the row: one dose out of the tank.",
      inputArcs: [
        { placeId: placeIds.tank, weight: 1, type: "standard" },
        { placeId: placeIds.dosing, weight: headCount, type: "read" },
      ],
      outputArcs: [{ placeId: placeIds.poured, weight: 1 }],
      lambdaType: "stochastic",
      lambdaCode: "return parameters.pour_rate;",
      transitionKernelCode: "",
      ...at(4, -2),
    },
    {
      id: "85229630-6608-4f14-91f0-438e5ad95f27",
      name: "Raise",
      description: "The row is full and the heads go back up.",
      inputArcs: [
        { placeId: placeIds.dosing, weight: headCount, type: "standard" },
        { placeId: placeIds.poured, weight: poursPerRow, type: "standard" },
      ],
      outputArcs: [{ placeId: placeIds.filled, weight: headCount }],
      lambdaType: "stochastic",
      lambdaCode: "return 3;",
      transitionKernelCode: carry("Dosing", "Filled", headCount),
      ...at(6, 0),
    },
    {
      id: "ed9d6f3f-029d-4199-aac1-07b5ce110fa2",
      name: "Discharge",
      description:
        "The belt takes the filled bottle furthest downstream out of the filler, which frees a head.",
      inputArcs: [
        { placeId: placeIds.filled, weight: 1, type: "standard" },
        { placeId: placeIds.takenHeads, weight: 1, type: "standard" },
      ],
      outputArcs: [{ placeId: placeIds.outfeed, weight: 1 }],
      lambdaType: "stochastic",
      lambdaCode: "return 4;",
      transitionKernelCode: carry("Filled", "Outfeed"),
      ...at(8, 0),
    },
    {
      id: "56e0aa29-9e1c-4c1f-aca2-30c971864713",
      name: "Collect",
      description: "A filled bottle leaves the end of the belt.",
      inputArcs: [{ placeId: placeIds.outfeed, weight: 1, type: "standard" }],
      outputArcs: [],
      lambdaType: "stochastic",
      lambdaCode: "return parameters.collect_rate;",
      transitionKernelCode: "",
      ...at(10, 0),
    },
  ],
  types: [
    {
      id: bottleTypeId,
      name: "Bottle",
      description:
        "One bottle on the belt. `id` stays the same from the infeed to the end of the belt.",
      iconSlug: "square",
      displayColor: "#4f8a8b",
      elements: [
        {
          id: "d6ce61ed-9fa7-466b-8b4f-1e206e54ac15",
          name: "id",
          type: "uuid",
        },
      ],
    },
  ],
  differentialEquations: [],
  parameters: [
    {
      id: "ce3fbbcc-0fe0-4e65-b6cd-9d745b99889c",
      name: "feed_rate",
      title: "Bottles fed per second",
      type: "real",
      defaultValue: "2.5",
    },
    {
      id: "15a05ea2-caf4-46a2-b105-56b32c7a2b39",
      name: "pour_rate",
      title: "Pours per second",
      type: "real",
      defaultValue: "5",
    },
    {
      id: "7d80cdc9-130c-4dd5-a2c7-263fe8e2d0fa",
      name: "collect_rate",
      title: "Bottles collected per second",
      type: "real",
      defaultValue: "2.5",
    },
    {
      id: "75e2716a-d02e-40b7-9583-ed28b3e1c390",
      name: "mix_rate",
      title: "Batches mixed per second",
      type: "real",
      defaultValue: "0.5",
    },
  ],
  metrics: [
    {
      id: "2f023b62-b6c7-4aec-b3b4-409ed88bfa65",
      name: "TankLevel",
      title: "Tank level",
      description: "The doses the mixing tank holds.",
      code: "return state.places.Tank.count;",
    },
  ],
  scenarios: [lineRunning],
  visualizers: [
    {
      id: "c935e0e0-fd6d-4bdd-91ef-a352dcc220bb",
      name: "Showroom",
      title: "Machine showroom",
      plugin: "hash.animated-scene",
      code: sceneCode(models),
    },
  ],
});
