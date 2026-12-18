// Writes the two scenes the harness scales: one that grows in draw calls and
// one that grows in triangles alone.
//
//   node prepare/scaling-scenes.mjs draws <count> <file.glb> > models/draws-<count>.json
//   node prepare/scaling-scenes.mjs spheres <count> > models/spheres-<count>.json
//
// `draws` declares one file under `count` URLs and draws each once. The
// viewer keeps a model per URL, so every mesh of the file is `count` draw
// calls, where `copies=` of the page draws many copies in one call each.
// `spheres` is the scene the pull request that added the viewer measured:
// `count` spheres in a cube, which the viewer draws in one call.
const [kind, countArgument, file] = process.argv.slice(2);
const count = Number(countArgument);

const placed = (position) => ({
  position,
  rotation: [0, 0, 0],
  scale: [1, 1, 1],
});

const scenes = {
  draws: () => {
    const names = Array.from({ length: count }, (_, index) => `M${index}`);
    return {
      models: Object.fromEntries(
        names.map((name, index) => [name, `/models/${file}?v=${index}`]),
      ),
      nodes: names.map((name, index) => ({
        kind: "model",
        name,
        size: null,
        ...placed([(index % 6) * 5, 0, Math.floor(index / 6) * 4]),
      })),
    };
  },
  spheres: () => {
    const side = Math.ceil(Math.cbrt(count));
    const colors = ["#2563eb", "#f59e0b", "#10b981", "#ef4444"];
    return {
      models: {},
      nodes: Array.from({ length: count }, (_, index) => ({
        kind: "sphere",
        radius: 0.4,
        ...placed([
          index % side,
          Math.floor(index / side) % side,
          Math.floor(index / (side * side)),
        ]),
        color: colors[index % colors.length],
        opacity: 1,
      })),
    };
  },
};

if (
  !Object.hasOwn(scenes, kind) ||
  !(count > 0) ||
  (kind === "draws" && !file)
) {
  console.error(
    "Usage: scaling-scenes.mjs draws <count> <file.glb> | spheres <count>",
  );
  process.exitCode = 1;
} else {
  console.log(JSON.stringify(scenes[kind]()));
}
