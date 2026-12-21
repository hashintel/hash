import { describe, expect, it } from "vitest";

import { sirModel } from "../examples/sir-model";
import { compileHirArtifacts } from "../hir";
import { analyzeCompilation } from "../webgpu/compilation-report";
import { webGpuAdaptiveCompilationRefusal } from "./webgpu-adaptive-compilation";

import type { SDCPN } from "../types/sdcpn";

const inputFor = (sdcpn: SDCPN) => ({
  sdcpn,
  artifacts: compileHirArtifacts(sdcpn, undefined, { includeHir: true })
    .artifacts,
});

const sir = sirModel.petriNetDefinition;

describe("webGpuAdaptiveCompilationRefusal", () => {
  it("takes a net whose rates are read from the marking and the parameters", () => {
    expect(webGpuAdaptiveCompilationRefusal(inputFor(sir))).toBeNull();
  });

  it("refuses a rate that draws a random number, on a net the GPU runs on the grid", () => {
    const [first, ...rest] = sir.transitions;
    const input = inputFor({
      ...sir,
      transitions: [
        { ...first!, lambdaCode: "return 10 * Math.random();" },
        ...rest,
      ],
    });

    expect(analyzeCompilation(input).gpuReady).toBe(true);
    expect(webGpuAdaptiveCompilationRefusal(input)).toBe(
      `WebGPU adaptive cannot run this net: transition \`${first!.name}\` draws a random number in its lambda, which would be drawn again at every sample`,
    );
  });
});
