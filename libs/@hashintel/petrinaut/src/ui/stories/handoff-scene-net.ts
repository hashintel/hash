import type { SDCPN } from "@hashintel/petrinaut-core";

const boxTypeId = "handoff_box";

/** The id of the scene, for a story to open it in place of the canvas. */
export const handoffSceneId = "handoff_floor";

/**
 * Six boxes, each with an identity that outlives every firing and the number
 * it is drawn with. A UUID is kept as text in a document.
 */
const boxes: [id: string, number: number][] = [
  ["0b0e6a52-7f0c-4c1e-9d55-1f1f6f2a0001", 1],
  ["0b0e6a52-7f0c-4c1e-9d55-1f1f6f2a0002", 2],
  ["0b0e6a52-7f0c-4c1e-9d55-1f1f6f2a0003", 3],
  ["0b0e6a52-7f0c-4c1e-9d55-1f1f6f2a0004", 4],
  ["0b0e6a52-7f0c-4c1e-9d55-1f1f6f2a0005", 5],
  ["0b0e6a52-7f0c-4c1e-9d55-1f1f6f2a0006", 6],
];

const place = (
  id: string,
  name: string,
  x: number,
  y: number,
): SDCPN["places"][number] => ({
  id,
  name,
  colorId: boxTypeId,
  dynamicsEnabled: false,
  x,
  y,
});

/**
 * Hands one box from `from` to `to` at `rate` a second. The kernel forwards
 * the box's `id`: left out, the engine would give the box a new one, and the
 * box in `to` would be another box to whatever draws it.
 */
const handoff = (
  id: string,
  name: string,
  from: { id: string; name: string },
  to: { id: string; name: string },
  rate: number,
  position: { x: number; y: number },
): SDCPN["transitions"][number] => ({
  id,
  name,
  inputArcs: [{ placeId: from.id, weight: 1, type: "standard" }],
  outputArcs: [{ placeId: to.id, weight: 1 }],
  lambdaType: "stochastic",
  lambdaCode: `return ${rate};`,
  transitionKernelCode: `const held = input.${from.name}[0];
return { ${to.name}: [{ id: held.id, number: held.number }] };`,
  ...position,
});

const belt = { id: "handoff_belt", name: "Belt" };
const machineA = { id: "handoff_a", name: "A" };
const machineB = { id: "handoff_b", name: "B" };
const machineC = { id: "handoff_c", name: "C" };

/**
 * The boxes of one place. A box is keyed by its `id`, so it is the same
 * shape wherever a firing puts it, and it is drawn at the root of the scene,
 * so its position is one the scene can move it from. It keeps a lane of its
 * own, `lane` across the floor, which leaves it one way to move: its own
 * handoffs.
 */
const boxesOf = (
  placeName: string,
  position: string,
): string => `{places.${placeName}.tokens.map((held) => {
      const lane = (held.number - 3.5) * 0.8;
      return (
        <group key={held.id} position={${position}}>
          <box size={0.6} color={colors[held.number - 1]} />
          <label position={[0, 0.7, 0]} fontSize={13}>{held.number}</label>
        </group>
      );
    })}`;

const sceneCode = `// Three machines in a row and the belt that brings a box back to the first.
// A fills a box, B checks it, C empties it. B is quick: a box often leaves B
// before it has been drawn arriving there.
const colors = ["#2563eb", "#dc2626", "#16a34a", "#d97706", "#7c3aed", "#0891b2"];
const machines = [
  { name: "A fills", x: -2.7 },
  { name: "B checks", x: 0 },
  { name: "C empties", x: 2.7 },
];
return (
  <Visualizer.Scene navigation="orbit" camera={[0, 10, 7.4]} target={[0, 0, -1]}>
    <box position={[0, -0.06, -1.2]} size={[8, 0.1, 8.4]} color="#b8c4d4" />
    <box position={[0, 0.02, -4.3]} size={[7.2, 0.06, 0.9]} color="#94a3b8" />
    <label position={[-3.9, 0.3, -3.5]} fontSize={11}>Belt</label>
    {machines.map((machine) => (
      <group key={machine.name} position={[machine.x, 0, 0]}>
        <box position={[0, 0.04, 0]} size={[1.6, 0.08, 5]} color="#f8fafc" />
        <label position={[0, 0.2, 2.85]} fontSize={11}>{machine.name}</label>
      </group>
    ))}
    ${boxesOf("Belt", "[lane * 1.6, 0.35, -4.3]")}
    ${boxesOf("A", "[-2.7, 0.38, lane]")}
    ${boxesOf("B", "[0, 0.38, lane]")}
    ${boxesOf("C", "[2.7, 0.38, lane]")}
  </Visualizer.Scene>
);`;

/**
 * Three machines that hand boxes on, drawn in 3D: the net behind the
 * animated moves of a scene. Each box carries a UUID through every firing,
 * the scene keys its shape by it, and the scene's engine moves the shape
 * from one machine to the next. B hands a box on after 0.4 s on average and
 * a movement lasts 0.6 s, so a second handoff often cuts the first.
 */
export const handoffSceneNet: SDCPN = {
  places: [
    place(belt.id, belt.name, 460, 60),
    place(machineA.id, machineA.name, 120, 260),
    place(machineB.id, machineB.name, 460, 260),
    place(machineC.id, machineC.name, 800, 260),
  ],
  transitions: [
    handoff("handoff_fill", "Fill", belt, machineA, 1, { x: 120, y: 60 }),
    handoff("handoff_check", "Check", machineA, machineB, 1, {
      x: 290,
      y: 260,
    }),
    handoff("handoff_empty", "Empty", machineB, machineC, 2.5, {
      x: 630,
      y: 260,
    }),
    handoff("handoff_return", "Return", machineC, belt, 1, { x: 800, y: 60 }),
  ],
  types: [
    {
      id: boxTypeId,
      name: "Box",
      iconSlug: "square",
      displayColor: "#2563eb",
      elements: [
        { id: "handoff_box_id", name: "id", type: "uuid" },
        { id: "handoff_box_number", name: "number", type: "integer" },
      ],
    },
  ],
  parameters: [],
  differentialEquations: [],
  scenarios: [
    {
      id: "handoff_six_boxes",
      name: "SixBoxes",
      title: "Six boxes",
      description: "Starts with six numbered boxes on the belt.",
      scenarioParameters: [],
      parameterOverrides: {},
      initialState: { type: "per_place", content: { [belt.id]: boxes } },
    },
  ],
  visualizers: [{ id: handoffSceneId, name: "Floor", code: sceneCode }],
};
