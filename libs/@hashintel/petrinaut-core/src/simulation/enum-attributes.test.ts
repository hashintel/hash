/**
 * End-to-end tests for enum attributes: a net whose tokens carry one enum
 * attribute that names an enum type and one that lists its own values is
 * checked, compiled and run, and its tokens read back.
 */
import { describe, expect, it } from "vitest";

import { inlineEnumTypes } from "../document/enum-types";
import { compileHirArtifacts } from "../hir";
import { computeTokenSlotLayout } from "../tokens/token-layout";
import { compilePetrinautModel } from "./compiled-model";

import type { SDCPN } from "../types/sdcpn";

const place = (id: string, name: string): SDCPN["places"][number] => ({
  id,
  name,
  colorId: "machine",
  dynamicsEnabled: false,
  x: 0,
  y: 0,
});

/**
 * Machines wait in `Pool`. `Start` takes one that is idle and puts it in
 * `Working` as busy, keeping its mode; a machine that is down stays.
 */
const machines = (kernelStatus = `"busy"`, lambdaStatus = `"idle"`): SDCPN => ({
  types: [
    {
      id: "status",
      name: "Status",
      iconSlug: "circle",
      displayColor: "#888888",
      elements: [],
      values: [
        { id: "v-idle", name: "idle" },
        { id: "v-busy", name: "busy" },
        { id: "v-down", name: "down", title: "Out of service" },
      ],
    },
    {
      id: "machine",
      name: "Machine",
      iconSlug: "circle",
      displayColor: "#FF0000",
      elements: [
        { id: "e-load", name: "load", type: "real" },
        { id: "e-status", name: "status", type: "enum", enumTypeId: "status" },
        {
          id: "e-mode",
          name: "mode",
          type: "enum",
          values: [
            { id: "v-auto", name: "auto" },
            { id: "v-manual", name: "manual" },
          ],
        },
      ],
    },
  ],
  differentialEquations: [],
  parameters: [],
  places: [place("pool", "Pool"), place("working", "Working")],
  transitions: [
    {
      id: "start",
      name: "Start",
      lambdaType: "predicate",
      inputArcs: [{ placeId: "pool", weight: 1, type: "standard" }],
      outputArcs: [{ placeId: "working", weight: 1 }],
      lambdaCode: `return input.Pool[0].status === ${lambdaStatus};`,
      transitionKernelCode: `const machine = input.Pool[0];
return {
  Working: [{ load: machine.load + 1, status: ${kernelStatus}, mode: machine.mode }],
};`,
      x: 0,
      y: 0,
    },
  ],
  metrics: [
    {
      id: "busy-manual",
      name: "BusyManual",
      code: `return state.places.Working.tokens.reduce(
  (count, machine) =>
    count + (machine.status === "busy" && machine.mode === "manual" ? 1 : 0),
  0,
);`,
    },
    {
      id: "down-waiting",
      name: "DownWaiting",
      code: `return state.places.Pool.tokens.reduce(
  (count, machine) => count + (machine.status === "down" ? 1 : 0),
  0,
);`,
    },
  ],
});

const initialMarking = {
  pool: [
    { load: 0, status: "idle", mode: "auto" },
    { load: 0, status: "down", mode: "auto" },
    { load: 0, status: "idle", mode: "manual" },
  ],
  working: [],
};

describe("enum attributes", () => {
  it("stores an enum value in one byte of the token", () => {
    const [machine] = inlineEnumTypes(machines()).types;
    const layout = computeTokenSlotLayout(machine!.elements);

    // load (f64) + status (u8) + mode (u8), padded to a multiple of 8.
    expect(layout.strideBytes).toBe(16);
    expect(
      layout.fields.map((field) => [field.element.name, field.kind]),
    ).toEqual([
      ["load", "f64"],
      ["status", "u8"],
      ["mode", "u8"],
    ]);
  });

  it("compiles code that reads and writes enum values", () => {
    expect(compileHirArtifacts(machines()).failures).toEqual([]);
  });

  it("runs a net whose guard and kernel read and write enum values", () => {
    const model = compilePetrinautModel({ sdcpn: machines() });
    const result = model.run({
      initialMarking,
      metrics: ["busy-manual", "down-waiting"],
      seed: 1,
      dt: 1,
      maxSteps: 10,
    });

    // The two idle machines start; the one that is down never does.
    expect(result.finalPlaceTokenCounts).toEqual({ pool: 1, working: 2 });
    expect(result.metrics).toEqual({ BusyManual: 1, DownWaiting: 1 });
  });

  it("refuses an initial token whose value the enum does not have", () => {
    const model = compilePetrinautModel({ sdcpn: machines() });

    expect(() =>
      model.run({
        initialMarking: {
          pool: [{ load: 0, status: "broken", mode: "auto" }],
        },
        seed: 1,
        dt: 1,
        maxSteps: 1,
      }),
    ).toThrow(/status must be one of "idle", "busy", "down"/);
  });

  it("reports a kernel that writes a value the enum does not have", () => {
    const { failures } = compileHirArtifacts(machines(`"bussy"`));

    expect(failures).toHaveLength(1);
    expect(failures[0]!.diagnostics[0]!.message).toBe(
      '`status` is one of "idle" | "busy" | "down" but received "bussy".',
    );
  });

  it("reports a comparison with a value the enum does not have", () => {
    const { failures } = compileHirArtifacts(machines(`"busy"`, `"idel"`));

    expect(failures).toHaveLength(1);
    expect(failures[0]!.diagnostics[0]!.message).toBe(
      '`==` compares "idle" | "busy" | "down" with "idel", which it is never equal to — the result is always false.',
    );
  });
});
