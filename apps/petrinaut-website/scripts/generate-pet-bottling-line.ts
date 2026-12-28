/**
 * Run `yarn workspace @apps/petrinaut-website examples:pet-bottling-line`
 * after editing the net, then `examples:generate` for its runtime artifacts.
 *
 * The eight meshes are original procedural Blender geometry (5.3.1, glTF
 * exporter 5.3.43), with no vendor CAD, textures or baked lighting. The
 * 5.5 × 4.5 × 2.25 m envelope and 500 ml rate use the DCGF 50-50-12 as a
 * size reference only. Wheel layout, ports, bottle and motion are inferred.
 * https://www.acefilling.com/carbonated-soft-drink-filling-machine482
 */
import { writeFile } from "node:fs/promises";

import { serializeSDCPN } from "@hashintel/petrinaut-core";

import { petBottlingLineNet } from "../../../libs/@hashintel/petrinaut/src/ui/stories/pet-bottling-line-net.ts";

const modelFile = serializeSDCPN({
  petriNetDefinition: petBottlingLineNet("/models/pet-bottling-line"),
  title: "PET Bottling Line",
  format: "json",
});

await writeFile(
  new URL("../src/examples/models/pet-bottling-line.json", import.meta.url),
  `${modelFile.trimEnd()}\n`,
);
