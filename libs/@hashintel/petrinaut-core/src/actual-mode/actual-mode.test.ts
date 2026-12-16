import { describe, expect, it } from "vitest";

import {
  createActualModeRecording,
  createActualModeTimelineFrameReader,
  parseActualModeRecording,
  retimeActualModeRecordingForReplay,
} from ".";
import {
  canonicalizePetrinautIds,
  toPetrinautId,
} from "../document/petrinaut-id";
import { compileHirArtifacts } from "../hir/compile";
import { createHirMetricEvaluator } from "../simulation/frames/hir-metric";

import type { SDCPN } from "../types/sdcpn";

const definition: SDCPN = {
  places: [
    {
      id: "queued",
      name: "Queued",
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
      initialState: { queued: 1 },
      transitionFirings: [
        {
          transitionId: "start",
          input: { queued: 1 },
          output: {},
          ts: "2026-06-05T10:00:00.000Z",
        },
      ],
      exportedAt: "2026-06-05T10:01:00.000Z",
    });

    expect(parseActualModeRecording(recording)).toEqual({
      ...recording,
      definition: canonicalizePetrinautIds(definition),
      initialState: { [toPetrinautId("queued")]: 1 },
      transitionFirings: [
        {
          transitionId: toPetrinautId("start"),
          input: { [toPetrinautId("queued")]: 1 },
          output: {},
          ts: "2026-06-05T10:00:00.000Z",
        },
      ],
    });
  });

  it("retimes transition firings relative to the first event", () => {
    const recording = createActualModeRecording({
      title: "Replay",
      source: null,
      definition,
      initialState: { queued: 2 },
      transitionFirings: [
        {
          transitionId: "first",
          input: { queued: 1 },
          output: {},
          ts: "2026-06-05T10:00:00.000Z",
        },
        {
          transitionId: "second",
          input: { queued: 1 },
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
      initialState: { queued: 1 },
      transitionFirings: [],
    });

    expect(parsed.definition.types).toEqual([]);
    expect(parsed.definition.places[0]?.id).toBe(toPetrinautId("queued"));
  });

  it("reads a recording made before names followed the rule, with its recorded values", () => {
    const parsed = parseActualModeRecording({
      version: 1,
      exportedAt: "2026-06-05T10:01:00.000Z",
      title: "Replay",
      source: null,
      definition: {
        places: [{ ...definition.places[0], colorId: "patient" }],
        transitions: [],
        types: [
          {
            id: "patient",
            name: "Patient",
            iconSlug: "circle",
            displayColor: "#000000",
            elements: [
              { elementId: "body-temp", name: "bodyTemp", type: "real" },
            ],
          },
        ],
        parameters: [
          {
            id: "fever",
            name: "Fever threshold",
            variableName: "fever_threshold",
            type: "real",
            defaultValue: "38",
          },
        ],
      },
      initialState: { queued: [{ bodyTemp: 37 }] },
      transitionFirings: [],
    });

    expect(parsed.definition.types[0]?.elements).toEqual([
      { id: toPetrinautId("body-temp"), name: "body_temp", type: "real" },
    ]);
    expect(parsed.definition.parameters[0]).toMatchObject({
      name: "fever_threshold",
      title: "Fever threshold",
    });
    expect(parsed.initialState).toEqual({
      [toPetrinautId("queued")]: [{ body_temp: 37 }],
    });
  });

  it("rejects transition firings with extra fields", () => {
    expect(() =>
      parseActualModeRecording({
        version: 1,
        exportedAt: "2026-06-05T10:01:00.000Z",
        title: "Replay",
        source: null,
        definition,
        initialState: { queued: 1, done: 0 },
        transitionFirings: [
          {
            transitionId: "finish",
            input: { queued: 1 },
            output: { done: 1 },
            unsupported: { done: 1 },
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
        initialState: { queued: 1, done: 0 },
        transitionFirings: [
          {
            transitionId: "finish",
            input: { queued: 1 },
            output: { done: [{}] },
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
            id: "done",
            name: "Done",
            colorId: null,
            dynamicsEnabled: false,
            x: 100,
            y: 0,
          },
        ],
      },
      initialState: { queued: 2, done: 0 },
      transitionFirings: [
        {
          transitionId: "finish",
          input: { queued: 1 },
          output: { done: 1 },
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
      queued: { tokenCount: 1 },
      done: { tokenCount: 1 },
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
        initialState: { queued: marking },
        transitionFirings: [],
        transitionFiringTimesMs: [],
        point: {
          kind: "initial",
          timeMs: 0,
          transitionFiringIndex: null,
        },
        number: 0,
      });

      expect(reader.getPlaceTokenCount("queued")).toBe(expected);
      expect(reader.toFrameState().places.queued?.tokenCount).toBe(expected);
      expect(reader.getRawView?.().placeCounts[0]).toBe(expected);
    },
  );

  it("keeps count-only coloured markings consistent for HIR metrics", () => {
    const colouredDefinition = {
      ...definition,
      places: [
        {
          ...definition.places[0]!,
          id: "items",
          name: "Items",
          colorId: "item",
        },
      ],
      types: [
        {
          id: "item",
          name: "Item",
          iconSlug: "circle",
          displayColor: "#00FF00",
          elements: [
            {
              id: "value",
              name: "value",
              type: "real",
            },
          ],
        },
      ],
      metrics: [
        {
          id: "item-count",
          name: "Item count",
          code: "return state.places.Items.tokens.length;",
        },
      ],
    } satisfies SDCPN;
    const reader = createActualModeTimelineFrameReader({
      definition: colouredDefinition,
      initialState: { items: 2.9 },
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
    const artifact = artifacts.metrics["item-count"];
    if (!artifact) {
      throw new Error("Expected the item-count HIR artifact");
    }
    const evaluate = createHirMetricEvaluator({
      metricName: "Item count",
      artifact,
      places: colouredDefinition.places,
    });

    const tokens = reader.getPlaceTokens(colouredDefinition.places[0]!);
    expect(reader.getPlaceTokenCount("items")).toBe(2);
    expect(tokens).toEqual([{ value: 0 }, { value: 0 }]);
    expect(evaluate(reader)).toBe(tokens.length);
  });
});
