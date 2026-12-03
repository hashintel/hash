import { describe, expect, test } from "vitest";

import { hashProcessEditorId } from "../hash/petrinaut-tools";
import { readRecordedCall, recordedCanonicalCallsOf } from "./recorded-calls";

const editor = { editor_id: hashProcessEditorId };

/** A net of its own, as the tools that define one take it. */
const desk = {
  id: "Desk",
  places: [],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
};

/** An instance as it was recorded: its component under `subnetId`. */
const deskInstance = {
  id: "Desk1",
  subnetId: "Desk",
  parameterValues: {},
  x: 0,
  y: 0,
};

describe("a call recorded under a tool named after the subnet", () => {
  test("is read as today's tool for a component, in its keys", () => {
    expect(
      readRecordedCall("petrinaut_update_subnet", {
        ...editor,
        subnetId: "Desk",
        update: { description: "Front desk" },
      }),
    ).toEqual({
      toolName: "petrinaut_update_component",
      input: {
        ...editor,
        componentId: "Desk",
        update: { description: "Front desk" },
      },
    });
    expect(readRecordedCall("removeSubnet", { subnetId: "Desk" })).toEqual({
      toolName: "removeComponent",
      input: { componentId: "Desk" },
    });
  });

  test("makes the canonical calls of that tool, the instances it holds read as a document's are", () => {
    expect(
      recordedCanonicalCallsOf("petrinaut_create_subnet", {
        ...editor,
        ...desk,
        id: "Hall",
        componentInstances: [deskInstance],
      }),
    ).toMatchObject([
      {
        toolName: "addComponent",
        input: {
          id: "Hall",
          componentInstances: [{ id: "Desk1", component: { id: "Desk" } }],
        },
      },
    ]);
    expect(
      recordedCanonicalCallsOf("petrinaut_remove_subnet", {
        ...editor,
        subnetId: "Desk",
      }),
    ).toEqual([
      {
        toolName: "removeComponent",
        input: { componentId: "Desk" },
      },
    ]);
  });
});

describe("a call recorded under a name that passed from the instance tool to the component tool", () => {
  test("is read as today's tool when its input fits it", () => {
    const input = {
      ...editor,
      componentId: "Desk",
      update: { description: "Front desk" },
    };

    expect(readRecordedCall("petrinaut_update_component", input)).toEqual({
      toolName: "petrinaut_update_component",
      input,
    });
    expect(
      readRecordedCall("petrinaut_create_component", { ...editor, ...desk })
        .toolName,
    ).toBe("petrinaut_create_component");
  });

  test("is read as the instance tool it was when its input fits that, its keys converted", () => {
    expect(
      readRecordedCall("petrinaut_create_component", {
        ...editor,
        ...deskInstance,
        targetSubnetId: "Hall",
      }),
    ).toEqual({
      toolName: "petrinaut_create_component_instance",
      input: {
        ...editor,
        id: "Desk1",
        component: { id: "Desk" },
        parameterValues: {},
        x: 0,
        y: 0,
        targetComponentId: "Hall",
      },
    });
    expect(
      recordedCanonicalCallsOf("petrinaut_update_component", {
        ...editor,
        instanceId: "Desk1",
        update: { subnetId: "Desk" },
        position: { x: 10, y: 20 },
        targetSubnetId: "Hall",
      }),
    ).toEqual([
      {
        toolName: "updateComponentInstance",
        input: {
          instanceId: "Desk1",
          update: { component: { id: "Desk" } },
          targetComponentId: "Hall",
        },
      },
      {
        toolName: "updateComponentInstancePosition",
        input: {
          instanceId: "Desk1",
          position: { x: 10, y: 20 },
          targetComponentId: "Hall",
        },
      },
    ]);
    expect(
      readRecordedCall("petrinaut_remove_component", {
        ...editor,
        instanceId: "Desk1",
      }).toolName,
    ).toBe("petrinaut_remove_component_instance");
  });

  test("makes no canonical call when its input fits neither, and does not throw", () => {
    const input = { ...editor, instanceId: "Desk1", moved: true };

    expect(readRecordedCall("petrinaut_update_component", input)).toEqual({
      toolName: "petrinaut_update_component",
      input,
    });
    expect(
      recordedCanonicalCallsOf("petrinaut_update_component", input),
    ).toEqual([]);
  });
});

describe("a call recorded under a name that has not changed", () => {
  test("has `targetSubnetId` read as `targetComponentId`", () => {
    expect(
      recordedCanonicalCallsOf("petrinaut_remove_place", {
        ...editor,
        placeId: "Triage",
        targetSubnetId: "Hall",
      }),
    ).toEqual([
      {
        toolName: "removePlace",
        input: { placeId: "Triage", targetComponentId: "Hall" },
      },
    ]);
    expect(
      readRecordedCall("addComponentInstance", {
        ...deskInstance,
        targetSubnetId: null,
      }).input,
    ).toEqual({
      id: "Desk1",
      component: { id: "Desk" },
      parameterValues: {},
      x: 0,
      y: 0,
      targetComponentId: null,
    });
  });

  test("is returned as it is when it is in today's keys", () => {
    const input = { ...editor, placeId: "Triage", targetComponentId: "Hall" };

    expect(readRecordedCall("petrinaut_remove_place", input).input).toBe(input);
    expect(readRecordedCall("ledger_commit", undefined)).toEqual({
      toolName: "ledger_commit",
      input: undefined,
    });
  });

  test("makes no canonical call when its tool does not take its input, and does not throw", () => {
    expect(
      recordedCanonicalCallsOf("petrinaut_remove_place", {
        ...editor,
        place: "Triage",
      }),
    ).toEqual([]);
  });

  test("makes no canonical call when it gave an entity a name beside its ID, as calls did before an entity had one readable ID", () => {
    expect(
      recordedCanonicalCallsOf("petrinaut_create_place", {
        ...editor,
        id: "triage",
        name: "Triage",
        colorId: null,
        dynamicsEnabled: false,
        x: 0,
        y: 0,
      }),
    ).toEqual([]);
    expect(
      recordedCanonicalCallsOf("petrinaut_create_subnet", {
        ...editor,
        ...desk,
        id: "hall",
        name: "Hall",
      }),
    ).toEqual([]);
  });
});
