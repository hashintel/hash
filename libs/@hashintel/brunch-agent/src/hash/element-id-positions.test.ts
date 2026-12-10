import { describe, expect, test } from "vitest";

import { elementIdPositionsOf } from "../petrinaut/element-references";
import {
  hashPetrinautTools,
  type HashPetrinautToolName,
} from "./petrinaut-tools";

/**
 * Every ID position of every one of HASH's Petrinaut tools, by role, as the
 * walk reads it from the tool's own schema: a reference names an element that
 * exists and is resolved; a created ID is what the call gives an element it
 * adds and passes as written. A merged update holds the positions of the
 * operations it runs, under its own field names. No HASH tool takes an arc ID.
 */
const expectedPositions: Record<
  HashPetrinautToolName,
  { readonly reference: readonly string[]; readonly created: readonly string[] }
> = {
  petrinaut_create_place: {
    reference: [
      "colorId",
      "dynamics[].differentialEquationId",
      "targetComponentId",
    ],
    created: ["id"],
  },
  petrinaut_update_place: {
    reference: [
      "placeId",
      "update.colorId",
      "update.dynamics[].differentialEquationId",
      "targetComponentId",
    ],
    created: [],
  },
  petrinaut_remove_place: {
    reference: ["placeId", "targetComponentId"],
    created: [],
  },
  petrinaut_create_transition: {
    reference: [
      "inputArcs[].placeId",
      "inputArcs[].endpoint.placeId",
      "inputArcs[].endpoint.componentInstanceId",
      "inputArcs[].endpoint.portPlaceId",
      "outputArcs[].placeId",
      "outputArcs[].endpoint.placeId",
      "outputArcs[].endpoint.componentInstanceId",
      "outputArcs[].endpoint.portPlaceId",
      "targetComponentId",
    ],
    created: ["id"],
  },
  petrinaut_update_transition: {
    reference: ["transitionId", "targetComponentId"],
    created: [],
  },
  petrinaut_remove_transition: {
    reference: ["transitionId", "targetComponentId"],
    created: [],
  },
  petrinaut_create_arc: {
    reference: [
      "transitionId",
      "placeId",
      "endpoint.placeId",
      "endpoint.componentInstanceId",
      "endpoint.portPlaceId",
      "targetComponentId",
    ],
    created: [],
  },
  petrinaut_update_arc: {
    reference: [
      "transitionId",
      "placeId",
      "endpoint.placeId",
      "endpoint.componentInstanceId",
      "endpoint.portPlaceId",
      "newPlaceId",
      "newEndpoint.placeId",
      "newEndpoint.componentInstanceId",
      "newEndpoint.portPlaceId",
      "targetComponentId",
    ],
    created: [],
  },
  petrinaut_remove_arc: {
    reference: [
      "transitionId",
      "placeId",
      "endpoint.placeId",
      "endpoint.componentInstanceId",
      "endpoint.portPlaceId",
      "targetComponentId",
    ],
    created: [],
  },
  petrinaut_create_type: {
    reference: ["targetComponentId"],
    created: ["id", "elements[].elementId"],
  },
  petrinaut_update_type: {
    reference: ["typeId", "targetComponentId"],
    created: [],
  },
  petrinaut_remove_type: {
    reference: ["typeId", "targetComponentId"],
    created: [],
  },
  petrinaut_create_type_element: {
    reference: ["typeId", "targetComponentId"],
    created: ["element.elementId"],
  },
  petrinaut_update_type_element: {
    reference: ["typeId", "elementId", "targetComponentId"],
    created: [],
  },
  petrinaut_remove_type_element: {
    reference: ["typeId", "elementId", "targetComponentId"],
    created: [],
  },
  petrinaut_create_equation: {
    reference: ["colorId", "targetComponentId"],
    created: ["id"],
  },
  petrinaut_update_equation: {
    reference: ["equationId", "update.colorId", "targetComponentId"],
    created: [],
  },
  petrinaut_remove_equation: {
    reference: ["equationId", "targetComponentId"],
    created: [],
  },
  petrinaut_create_parameter: {
    reference: ["targetComponentId"],
    created: ["id"],
  },
  petrinaut_update_parameter: {
    reference: ["parameterId", "targetComponentId"],
    created: [],
  },
  petrinaut_remove_parameter: {
    reference: ["parameterId", "targetComponentId"],
    created: [],
  },
  petrinaut_create_scenario: {
    reference: [
      "parameterOverrides{key}",
      "initialState.content{key}",
      "initialState.content.netParameters[].parameterId",
      "initialState.content.places{key}",
    ],
    created: ["id"],
  },
  petrinaut_update_scenario: {
    reference: [
      "scenarioId",
      "update.parameterOverrides{key}",
      "update.initialState.content{key}",
      "update.initialState.content.netParameters[].parameterId",
      "update.initialState.content.places{key}",
    ],
    created: [],
  },
  petrinaut_remove_scenario: {
    reference: ["scenarioId"],
    created: [],
  },
  petrinaut_create_metric: {
    reference: [],
    created: ["id"],
  },
  petrinaut_update_metric: {
    reference: ["metricId"],
    created: [],
  },
  petrinaut_remove_metric: {
    reference: ["metricId"],
    created: [],
  },
  petrinaut_create_component: {
    reference: [
      "implements[]",
      "places[].colorId",
      "places[].dynamics[].differentialEquationId",
      "transitions[].inputArcs[].placeId",
      "transitions[].inputArcs[].endpoint.placeId",
      "transitions[].inputArcs[].endpoint.componentInstanceId",
      "transitions[].inputArcs[].endpoint.portPlaceId",
      "transitions[].outputArcs[].placeId",
      "transitions[].outputArcs[].endpoint.placeId",
      "transitions[].outputArcs[].endpoint.componentInstanceId",
      "transitions[].outputArcs[].endpoint.portPlaceId",
      "differentialEquations[].colorId",
      "componentInstances[].component.id",
      "componentInstances[].parameterValues{key}",
      "componentInstances[].implementation.id",
      "fusions[].members[].placeId",
      "fusions[].members[].componentInstanceId",
      "fusions[].members[].portPlaceId",
    ],
    created: [
      "id",
      "places[].id",
      "transitions[].id",
      "types[].id",
      "types[].elements[].elementId",
      "differentialEquations[].id",
      "parameters[].id",
      "componentInstances[].id",
      "fusions[].id",
    ],
  },
  petrinaut_update_component: {
    reference: ["componentId", "update.implements[]"],
    created: [],
  },
  petrinaut_remove_component: {
    reference: ["componentId"],
    created: [],
  },
  petrinaut_set_implementation: {
    reference: ["interfaceId", "implementationId"],
    created: [],
  },
  petrinaut_create_component_instance: {
    reference: [
      "component.id",
      "parameterValues{key}",
      "implementation.id",
      "targetComponentId",
    ],
    created: ["id"],
  },
  petrinaut_update_component_instance: {
    reference: [
      "instanceId",
      "update.component.id",
      "update.parameterValues{key}",
      "update.implementation.id",
      "targetComponentId",
    ],
    created: [],
  },
  petrinaut_remove_component_instance: {
    reference: ["instanceId", "targetComponentId"],
    created: [],
  },
  petrinaut_create_fusion: {
    reference: [
      "members[].placeId",
      "members[].componentInstanceId",
      "members[].portPlaceId",
      "targetComponentId",
    ],
    created: ["id"],
  },
  petrinaut_update_fusion: {
    reference: ["fusionId", "targetComponentId"],
    created: [],
  },
  petrinaut_remove_fusion: {
    reference: ["fusionId", "targetComponentId"],
    created: [],
  },
  petrinaut_create_fusion_member: {
    reference: [
      "fusionId",
      "member.placeId",
      "member.componentInstanceId",
      "member.portPlaceId",
      "targetComponentId",
    ],
    created: [],
  },
  petrinaut_remove_fusion_member: {
    reference: [
      "fusionId",
      "member.placeId",
      "member.componentInstanceId",
      "member.portPlaceId",
      "targetComponentId",
    ],
    created: [],
  },
  petrinaut_replace_fusion_member: {
    reference: [
      "fusionId",
      "member.placeId",
      "member.componentInstanceId",
      "member.portPlaceId",
      "replacement.placeId",
      "replacement.componentInstanceId",
      "replacement.portPlaceId",
      "targetComponentId",
    ],
    created: [],
  },
  petrinaut_create_experiment: {
    reference: ["scenarioId", "metricIds[]", "execution.objectiveMetricId"],
    created: [],
  },
  petrinaut_get_net: { reference: [], created: [] },
  petrinaut_get_diagnostics: { reference: [], created: [] },
  petrinaut_set_net_title: { reference: [], created: [] },
  petrinaut_layout_auto: { reference: [], created: [] },
  petrinaut_read_guide: { reference: [], created: [] },
};

const pathsOf = (toolName: string, role: string) =>
  elementIdPositionsOf(toolName)
    .filter((position) => position.role === role && position.form === "id")
    .map(({ path }) => path);

describe("the ID positions the walk reads from each of HASH's Petrinaut tools", () => {
  test("cover every tool", () => {
    expect(Object.keys(expectedPositions).sort()).toEqual(
      Object.keys(hashPetrinautTools).sort(),
    );
  });

  test.each(Object.entries(expectedPositions))(
    "%s: references and created IDs are the expected positions",
    (toolName, expected) => {
      expect({
        reference: pathsOf(toolName, "reference"),
        created: pathsOf(toolName, "created"),
      }).toEqual(expected);
      expect(
        elementIdPositionsOf(toolName).filter(({ form }) => form !== "id"),
      ).toEqual([]);
    },
  );

  test("a tool that runs one canonical operation reads that operation's positions", () => {
    for (const [toolName, { operations }] of Object.entries(
      hashPetrinautTools,
    )) {
      const [operation, ...others] = operations;
      // The read and the experiment stand in with inputs of their own.
      if (others.length > 0 || toolName === "petrinaut_get_net") continue;
      expect({ toolName, positions: elementIdPositionsOf(toolName) }).toEqual({
        toolName,
        positions: elementIdPositionsOf(operation),
      });
    }
  });
});
