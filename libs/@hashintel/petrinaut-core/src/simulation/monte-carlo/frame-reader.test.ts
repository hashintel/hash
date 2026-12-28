import { describe, expect, it } from "vitest";

import { compileHirArtifacts } from "../../hir";
import { advanceRun } from "./advance-run";
import { createMonteCarloRunFrameView } from "./frame-reader";
import { createRunState } from "./run-state";

import type { SDCPN } from "../../types/sdcpn";

/** A source that puts one token into `sink` at every step. */
const source: SDCPN = {
  places: [
    {
      id: "sink",
      name: "Sink",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
  ],
  transitions: [
    {
      id: "produce",
      name: "Produce",
      inputArcs: [],
      outputArcs: [{ placeId: "sink", weight: 1 }],
      lambdaType: "predicate",
      lambdaCode: "export default Lambda(() => true);",
      transitionKernelCode: "export default TransitionKernel(() => ({}));",
      x: 0,
      y: 0,
    },
  ],
  types: [],
  differentialEquations: [],
  parameters: [],
};

describe("createMonteCarloRunFrameView", () => {
  it("gives the buffers the run stands at, through one view", () => {
    const run = createRunState(
      {
        sdcpn: source,
        initialMarking: { sink: 0 },
        parameterValues: {},
        seed: 1,
        dt: 1,
        maxTime: 5,
        runCount: 1,
        hirArtifacts: compileHirArtifacts(source).artifacts,
      },
      undefined,
      0,
    );
    const frame = createMonteCarloRunFrameView(run);
    const first = frame.getRawView();
    const sink = first.placeIndexById.get("sink")!;
    expect(first.placeCounts[sink]).toBe(0);
    expect(first.parameterValues).toBe(run.parameterValues);

    const buffers = new Set([first.placeCounts]);
    let steps = 0;
    while (advanceRun(run)) {
      steps += 1;
      const view = frame.getRawView();
      expect(view).toBe(first);
      expect(view.placeCounts).toBe(run.currentFrame.placeCounts);
      expect(view.placeOffsets).toBe(run.currentFrame.placeOffsets);
      expect(view.f64).toBe(run.currentFrame.tokenViews.f64);
      expect(view.placeCounts[sink]).toBe(steps);
      buffers.add(view.placeCounts);
    }
    expect(steps).toBe(5);
    // The run went from one of its buffers to the other, and the view with it.
    expect(buffers.size).toBe(2);
  });
});
