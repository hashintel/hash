/**
 * Writes the Satellite Launcher in 3D example: its model file, and the six
 * `.glb` files its scenes draw, into `public/models/satellites`.
 *
 * The net and the models are the ones of the editor's Storybook story. The
 * scenes name the models by a path of this site, so they load from the page's
 * own origin, and a net saved from the example finds them again after a
 * deployment. Run it again when the story's net or its models change:
 *
 *   yarn workspace @apps/petrinaut-website examples:satellite-launcher-3d
 */
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { serializeSDCPN } from "@hashintel/petrinaut-core";

import { satellitesSceneNet } from "../../../libs/@hashintel/petrinaut/src/ui/stories/satellites-scene-net.ts";

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const storyModelsDirectory = resolve(
  scriptDirectory,
  "../../../libs/@hashintel/petrinaut/src/ui/stories/models/satellites",
);
const publicModelsDirectory = resolve(
  scriptDirectory,
  "../public/models/satellites",
);
const modelFilePath = resolve(
  scriptDirectory,
  "../src/examples/models/satellite-launcher-3d.json",
);

const modelNames = [
  "earth",
  "moon",
  "mars",
  "satellite",
  "debris",
  "sky",
] as const;

const publicPath = (name: (typeof modelNames)[number]) =>
  `/models/satellites/${name}.glb`;

await mkdir(publicModelsDirectory, { recursive: true });
await Promise.all(
  modelNames.map((name) =>
    copyFile(
      resolve(storyModelsDirectory, `${name}.glb`),
      resolve(publicModelsDirectory, `${name}.glb`),
    ),
  ),
);

const modelFile = serializeSDCPN({
  petriNetDefinition: satellitesSceneNet({
    earth: publicPath("earth"),
    moon: publicPath("moon"),
    mars: publicPath("mars"),
    satellite: publicPath("satellite"),
    debris: publicPath("debris"),
    sky: publicPath("sky"),
  }),
  title: "Satellite Launcher in 3D",
  format: "json",
});

await writeFile(modelFilePath, `${modelFile.trimEnd()}\n`, "utf8");
process.stdout.write(`wrote ${modelFilePath}\n`);
