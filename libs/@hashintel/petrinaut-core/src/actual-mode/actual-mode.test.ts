import { describe, expect, it } from "vitest";

import {
  createActualModeRecording,
  createActualModeTimelineFrameReader,
  parseActualModeRecording,
  retimeActualModeRecordingForReplay,
} from ".";
import { compileHirArtifacts } from "../hir/compile";
import { createHirMetricEvaluator } from "../simulation/frames/hir-metric";

import type { SDCPN } from "../types/sdcpn";

const definition: SDCPN = {
  places: [
    {
      id: "Queued",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
  ],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
};

describe("Actual mode recordings", () => {
  it("parses exported recordings", () => {
    const recording = createActualModeRecording({
      title: "Replay",
      source: {
        id: "run-1",
        label: "Run 1",
      },
      definition,
      initialState: { Queued: 1 },
      transitionFirings: [
        {
          transitionId: "Start",
          input: { Queued: 1 },
          output: {},
          ts: "2026-06-05T10:00:00.000Z",
        },
      ],
      exportedAt: "2026-06-05T10:01:00.000Z",
    });

    expect(parseActualModeRecording(recording)).toEqual(recording);
  });

  it("brings a recording saved before ids were readable to the ids its definition has now", () => {
    const doneId = "5F0C2B9E-7A41-4D6B-9C3E-2A1B4C5D6E7F";
    const parsed = parseActualModeRecording({
      version: 1,
      exportedAt: "2026-06-05T10:01:00.000Z",
      title: "Replay",
      source: { id: "run-1", label: "Run 1" },
      definition: {
        ...definition,
        places: [
          { ...definition.places[0]!, id: "queued", name: "Queued" },
          { ...definition.places[0]!, id: doneId, name: "Done", x: 100 },
        ],
        transitions: [
          {
            id: "start",
            name: "Start work",
            inputArcs: [{ placeId: "queued", weight: 1, type: "standard" }],
            outputArcs: [{ placeId: doneId, weight: 1 }],
            lambdaType: "predicate",
            lambdaCode: "",
            transitionKernelCode: "",
            x: 50,
            y: 0,
          },
        ],
      },
      initialState: { queued: 1, [doneId]: 0 },
      transitionFirings: [
        {
          transitionId: "start",
          input: { queued: 1 },
          output: { [doneId]: 1 },
          ts: "2026-06-05T10:00:00.000Z",
        },
        {
          transitionId: "not-in-the-definition",
          input: {},
          output: {},
          ts: "2026-06-05T10:00:01.000Z",
        },
      ],
    });

    expect(parsed.definition.places.map((place) => place.id)).toEqual([
      "Queued",
      "Done",
    ]);
    expect(parsed.definition.transitions.map(({ id }) => id)).toEqual([
      "StartWork",
    ]);
    expect(parsed.initialState).toEqual({ Queued: 1, Done: 0 });
    expect(parsed.transitionFirings).toEqual([
      {
        transitionId: "StartWork",
        input: { Queued: 1 },
        output: { Done: 1 },
        ts: "2026-06-05T10:00:00.000Z",
      },
      {
        transitionId: "not-in-the-definition",
        input: {},
        output: {},
        ts: "2026-06-05T10:00:01.000Z",
      },
    ]);
  });

  it("retimes transition firings relative to the first event", () => {
    const recording = createActualModeRecording({
      title: "Replay",
      source: null,
      definition,
      initialState: { Queued: 2 },
      transitionFirings: [
        {
          transitionId: "First",
          input: { Queued: 1 },
          output: {},
          ts: "2026-06-05T10:00:00.000Z",
        },
        {
          transitionId: "Second",
          input: { Queued: 1 },
          output: {},
          ts: "2026-06-05T10:00:03.250Z",
        },
      ],
    });

    const retimed = retimeActualModeRecordingForReplay(
      recording,
      Date.parse("2026-06-05T12:00:00.000Z"),
    );

    expect(retimed.transitionFirings.map((firing) => firing.ts)).toEqual([
      "2026-06-05T12:00:00.000Z",
      "2026-06-05T12:00:03.250Z",
    ]);
  });

  it("fills the collections a recorded definition omits", () => {
    const parsed = parseActualModeRecording({
      version: 1,
      exportedAt: "2026-06-05T10:01:00.000Z",
      title: "Replay",
      source: null,
      definition: { places: definition.places, transitions: [] },
      initialState: { Queued: 1 },
      transitionFirings: [],
    });

    expect(parsed.definition.types).toEqual([]);
    expect(parsed.definition.places[0]?.id).toBe("Queued");
  });

  it("rejects transition firings with extra fields", () => {
    expect(() =>
      parseActualModeRecording({
        version: 1,
        exportedAt: "2026-06-05T10:01:00.000Z",
        title: "Replay",
        source: null,
        definition,
        initialState: { Queued: 1, Done: 0 },
        transitionFirings: [
          {
            transitionId: "Finish",
            input: { Queued: 1 },
            output: { Done: 1 },
            unsupported: { Done: 1 },
            ts: "2026-06-05T10:00:00.000Z",
          },
        ],
      }),
    ).toThrow();
  });

  it("rejects transition firings with non-count effect values", () => {
    expect(() =>
      parseActualModeRecording({
        version: 1,
        exportedAt: "2026-06-05T10:01:00.000Z",
        title: "Replay",
        source: null,
        definition,
        initialState: { Queued: 1, Done: 0 },
        transitionFirings: [
          {
            transitionId: "Finish",
            input: { Queued: 1 },
            output: { Done: [{}] },
            ts: "2026-06-05T10:00:00.000Z",
          },
        ],
      }),
    ).toThrow();
  });

  it("reconstructs timeline markings from firing effects", () => {
    const reader = createActualModeTimelineFrameReader({
      definition: {
        ...definition,
        places: [
          ...definition.places,
          {
            id: "Done",
            colorId: null,
            dynamicsEnabled: false,
            x: 100,
            y: 0,
          },
        ],
      },
      initialState: { Queued: 2, Done: 0 },
      transitionFirings: [
        {
          transitionId: "Finish",
          input: { Queued: 1 },
          output: { Done: 1 },
          ts: "2026-06-05T10:00:00.000Z",
        },
      ],
      transitionFiringTimesMs: [0],
      point: {
        kind: "transition_firing",
        timeMs: 0,
        transitionFiringIndex: 0,
      },
      number: 1,
    });

    expect(reader.toFrameState().places).toEqual({
      Queued: { tokenCount: 1 },
      Done: { tokenCount: 1 },
    });
  });

  it.each([
    { marking: -1, expected: 0 },
    { marking: 2.9, expected: 2 },
  ])(
    "normalizes a numeric marking of $marking consistently",
    ({ marking, expected }) => {
      const reader = createActualModeTimelineFrameReader({
        definition,
        initialState: { Queued: marking },
        transitionFirings: [],
        transitionFiringTimesMs: [],
        point: {
          kind: "initial",
          timeMs: 0,
          transitionFiringIndex: null,
        },
        number: 0,
      });

      expect(reader.getPlaceTokenCount("Queued")).toBe(expected);
      expect(reader.toFrameState().places.Queued?.tokenCount).toBe(expected);
      expect(reader.getRawView?.().placeCounts[0]).toBe(expected);
    },
  );

  it("keeps count-only coloured markings consistent for HIR metrics", () => {
    const colouredDefinition = {
      ...definition,
      places: [
        {
          ...definition.places[0]!,
          id: "Items",
          colorId: "Item",
        },
      ],
      types: [
        {
          id: "Item",
          iconSlug: "circle",
          displayColor: "#00FF00",
          elements: [
            {
              id: "value",
              type: "real",
            },
          ],
        },
      ],
      metrics: [
        {
          id: "item_count",
          code: "return state.places.Items.tokens.length;",
        },
      ],
    } satisfies SDCPN;
    const reader = createActualModeTimelineFrameReader({
      definition: colouredDefinition,
      initialState: { Items: 2.9 },
      transitionFirings: [],
      transitionFiringTimesMs: [],
      point: {
        kind: "initial",
        timeMs: 0,
        transitionFiringIndex: null,
      },
      number: 0,
    });
    const { artifacts, failures } = compileHirArtifacts(colouredDefinition);
    expect(failures).toEqual([]);
    const artifact = artifacts.metrics.item_count;
    if (!artifact) {
      throw new Error("Expected the item_count HIR artifact");
    }
    const evaluate = createHirMetricEvaluator({
      metricName: "item_count",
      artifact,
      places: colouredDefinition.places,
    });

    const tokens = reader.getPlaceTokens(colouredDefinition.places[0]!);
    expect(reader.getPlaceTokenCount("Items")).toBe(2);
    expect(tokens).toEqual([{ value: 0 }, { value: 0 }]);
    expect(evaluate(reader)).toBe(tokens.length);
  });
});
