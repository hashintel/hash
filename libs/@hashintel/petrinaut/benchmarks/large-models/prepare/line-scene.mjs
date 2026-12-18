// Writes the scene the harness measures as a whole: a packing line of 19
// machines from five models, a floor and a queue of 24 cases.
//
//   node prepare/line-scene.mjs <variant> [Rack=<variant>] > models/line-<variant>.json
//   node prepare/line-scene.mjs assembled:<file.glb> > models/line-assembled.json
//
// The first form names one file per model, `<name>-<variant>.glb`, and places
// each where it stands; `Rack=small` takes another variant for one model.
// The second names one file that holds the whole line
// (see `assemble-scene.py`) and places it once. Both draw the same floor and
// cases, as solids, since those are what a net's state would move.
const [variant = "prepared", ...others] = process.argv.slice(2);
const variantOf = Object.fromEntries(others.map((other) => other.split("=")));

const placed = (position, turn = 0) => ({
  position,
  rotation: [0, turn, 0],
  scale: [1, 1, 1],
});
const model = (name, position, turn) => ({
  kind: "model",
  name,
  size: null,
  ...placed(position, turn),
});
const row = (count, place) =>
  Array.from({ length: count }, (_, index) => place(index));

/** Every machine of the line: metres, `y` up, each model keeping the origin of its file. */
const machines = [
  ...row(4, (index) => model("Conveyor", [index * 4, 0, 0])),
  model("Junction", [16, 0, -2.3]),
  model("Junction", [19.2, 0, -2.3]),
  ...row(3, (index) =>
    model("Workstation", [2 + index * 4.5, 0, 4], Math.PI / 2),
  ),
  ...row(6, (index) => model("Rack", [1.6 + index * 3.3, 0, -6])),
  ...row(4, (index) => model("Compressor", [1 + index * 4.5, 0, 2.2])),
];

const solids = [
  {
    kind: "box",
    size: [30, 0.1, 18],
    color: "#e2e8f0",
    opacity: 1,
    ...placed([10.5, -0.05, -1]),
  },
  ...row(24, (index) => ({
    kind: "box",
    size: [0.4, 0.3, 0.3],
    color: "#b08968",
    opacity: 1,
    ...placed([0.4 + index * 0.62, 1.05, -0.35]),
  })),
];

const files = {
  Conveyor: "a48",
  Junction: "a47",
  Workstation: "workstation",
  Rack: "rack",
  Compressor: "compressor",
};

const scene = variant.startsWith("assembled:")
  ? {
      models: { Line: `/models/${variant.slice("assembled:".length)}` },
      nodes: [model("Line", [0, 0, 0]), ...solids],
    }
  : {
      models: Object.fromEntries(
        Object.entries(files).map(([name, file]) => [
          name,
          `/models/${file}-${variantOf[name] ?? variant}.glb`,
        ]),
      ),
      nodes: [...machines, ...solids],
    };

console.log(JSON.stringify(scene, null, 2));
