/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { ActualModeContext } from "../../../../../../react/host/actual-mode-context";
import { ActualEventsContent as Events } from "./actual-events";

import type { SDCPN } from "@hashintel/petrinaut-core";

const definition: SDCPN = {
  places: [
    {
      id: "Queue",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
    {
      id: "Served",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
  ],
  transitions: [
    {
      id: "Serve",
      inputArcs: [],
      outputArcs: [],
      lambdaType: "predicate",
      lambdaCode: "",
      transitionKernelCode: "",
      x: 0,
      y: 0,
    },
  ],
  types: [],
  differentialEquations: [],
  parameters: [],
};

afterEach(cleanup);

describe("Actual mode events", () => {
  it("lists the transition and places of each event by their ids", () => {
    render(
      <ActualModeContext
        value={{
          available: true,
          source: { id: "run-1" },
          status: "complete",
          title: null,
          definition,
          initialState: {},
          transitionFirings: [
            {
              transitionId: "Serve",
              input: { Queue: 1 },
              output: { Served: 1 },
              ts: "2026-10-07T00:00:00.000Z",
            },
          ],
          timelineStartedAtMs: null,
          timelineNowMs: null,
          error: null,
        }}
      >
        <Events />
      </ActualModeContext>,
    );

    expect(screen.getByText("Serve")).not.toBeNull();
    expect(screen.getByText("Queue: 1")).not.toBeNull();
    expect(screen.getByText("Served: 1")).not.toBeNull();
  });
});
