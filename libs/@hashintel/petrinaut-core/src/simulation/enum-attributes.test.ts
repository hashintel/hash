/**
 * End-to-end tests for enum attributes: a net whose tokens carry one enum
 * attribute that names an enum of the net and one that lists its own values is
 * checked, compiled and run, and its tokens read back.
 */
import { describe, expect, it } from "vitest";

import { inlineEnums } from "../document/enums";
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
const machines = (kernelStatus = `"Busy"`, lambdaStatus = `"Idle"`): SDCPN => ({
  enums: [
    {
      id: "status",
      name: "Status",
      values: [
        { id: "v-idle", name: "Idle" },
        { id: "v-busy", name: "Busy" },
        { id: "v-down", name: "Down", title: "Out of service" },
      ],
    },
  ],
  types: [
    {
      id: "machine",
      name: "Machine",
      iconSlug: "circle",
      displayColor: "#FF0000",
      elements: [
        { id: "e-load", name: "load", type: "real" },
        { id: "e-status", name: "status", type: "enum", enumId: "status" },
        {
          id: "e-mode",
          name: "mode",
          type: "enum",
          values: [
            { id: "v-auto", name: "Auto" },
            { id: "v-manual", name: "Manual" },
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
    count + (machine.status === "Busy" && machine.mode === "Manual" ? 1 : 0),
  0,
);`,
    },
    {
      id: "down-waiting",
      name: "DownWaiting",
      code: `return state.places.Pool.tokens.reduce(
  (count, machine) => count + (machine.status === "Down" ? 1 : 0),
  0,
);`,
    },
  ],
});

const initialMarking = {
  pool: [
    { load: 0, status: "Idle", mode: "Auto" },
    { load: 0, status: "Down", mode: "Auto" },
    { load: 0, status: "Idle", mode: "Manual" },
  ],
  working: [],
};

describe("enum attributes", () => {
  it("stores an enum value in one byte of the token", () => {
    const [machine] = inlineEnums(machines()).types;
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
          pool: [{ load: 0, status: "Broken", mode: "Auto" }],
        },
        seed: 1,
        dt: 1,
        maxSteps: 1,
      }),
    ).toThrow(/status must be one of "Idle", "Busy", "Down"/);
  });

  it("reports a kernel that writes a value the enum does not have", () => {
    const { failures } = compileHirArtifacts(machines(`"Bussy"`));

    expect(failures).toHaveLength(1);
    expect(failures[0]!.diagnostics[0]!.message).toBe(
      '`status` is one of "Idle" | "Busy" | "Down" but received "Bussy".',
    );
  });

  it("reports a comparison with a value the enum does not have", () => {
    const { failures } = compileHirArtifacts(machines(`"Busy"`, `"Idel"`));

    expect(failures).toHaveLength(1);
    expect(failures[0]!.diagnostics[0]!.message).toBe(
      '`==` compares "Idle" | "Busy" | "Down" with "Idel", which it is never equal to — the result is always false.',
    );
  });
});
