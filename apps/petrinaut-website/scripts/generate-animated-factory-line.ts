/**
 * Writes the model file of the Animated Factory Line example.
 *
 * The net is the one of the editor's Storybook story. Run it again when the
 * story's net changes, then `examples:generate` for the example's artifacts:
 *
 *   yarn workspace @apps/petrinaut-website examples:animated-factory-line
 */
import { writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { serializeSDCPN } from "@hashintel/petrinaut-core";

import { factoryLineNet } from "../../../libs/@hashintel/petrinaut/src/ui/stories/factory-line-net.ts";

const modelFilePath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../src/examples/models/animated-factory-line.json",
);

const modelFile = serializeSDCPN({
  petriNetDefinition: factoryLineNet(),
  title: "Animated Factory Line",
  format: "json",
});

await writeFile(modelFilePath, `${modelFile.trimEnd()}\n`, "utf8");
process.stdout.write(`wrote ${modelFilePath}\n`);
