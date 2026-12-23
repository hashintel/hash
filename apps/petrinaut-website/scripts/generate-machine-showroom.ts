/**
 * Writes the model file of the Machine Showroom example.
 *
 * The net is the one beside the editor's Storybook stories. Its scene draws
 * the model files in `public/models/machine-showroom`, which were generated
 * in Blender, and names them by a path of this site, as the Satellite
 * Launcher in 3D example names its own. Run it again when the net changes,
 * then `examples:generate` for the example's artifacts:
 *
 *   yarn workspace @apps/petrinaut-website examples:machine-showroom
 */
import { writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { serializeSDCPN } from "@hashintel/petrinaut-core";

import { machineShowroomNet } from "../../../libs/@hashintel/petrinaut/src/ui/stories/machine-showroom-net.ts";

const modelFilePath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../src/examples/models/machine-showroom.json",
);

const modelFile = serializeSDCPN({
  petriNetDefinition: machineShowroomNet({
    tank: "/models/machine-showroom/tank.glb",
    level: "/models/machine-showroom/level.glb",
    frame: "/models/machine-showroom/filler/frame.glb",
    belt: "/models/machine-showroom/filler/belt.glb",
    guardLeft: "/models/machine-showroom/filler/guard-left.glb",
    guardRight: "/models/machine-showroom/filler/guard-right.glb",
    head: "/models/machine-showroom/filler/head.glb",
    bottle: "/models/machine-showroom/filler/bottle.glb",
    fill: "/models/machine-showroom/filler/fill.glb",
  }),
  title: "Machine Showroom",
  format: "json",
});

await writeFile(modelFilePath, `${modelFile.trimEnd()}\n`, "utf8");
process.stdout.write(`wrote ${modelFilePath}\n`);
