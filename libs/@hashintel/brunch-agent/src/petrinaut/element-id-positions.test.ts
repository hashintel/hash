import { describe, expect, test } from "vitest";

import { petrinautAiTools } from "@hashintel/petrinaut-core/ai";

import { brunchTools } from "../constants";
import { elementIdPositionsOf } from "./element-references";

/**
 * Every ID position of every tool the Petrinaut agent mounts, by role: a
 * reference names an element that exists and is resolved; a created ID is
 * what the call gives an element it adds and passes as written; an arc ID is
 * a reference holding two IDs. Paths join field names with `.`, mark an
 * array's items `[]` and a record's keys `{key}`.
 */
const expectedPositions: Record<
  string,
  {
    readonly reference: readonly string[];
    readonly created: readonly string[];
    readonly arcId?: readonly string[];
  }
> = {
  addPlace: {
    reference: [
      "colorId",
      "dynamics[].differentialEquationId",
      "targetComponentId",
    ],
    created: ["id"],
  },
  updatePlace: {
    reference: [
      "placeId",
      "update.colorId",
      "update.dynamics[].differentialEquationId",
      "targetComponentId",
    ],
    created: [],
  },
  updatePlacePosition: {
    reference: ["placeId", "targetComponentId"],
    created: [],
  },
  removePlace: { reference: ["placeId", "targetComponentId"], created: [] },
  addTransition: {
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
  updateTransition: {
    reference: ["transitionId", "targetComponentId"],
    created: [],
  },
  updateTransitionPosition: {
    reference: ["transitionId", "targetComponentId"],
    created: [],
  },
  removeTransition: {
    reference: ["transitionId", "targetComponentId"],
    created: [],
  },
  addArc: {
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
  removeArc: {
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
  updateArcWeight: {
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
  updateArcType: {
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
  updateArcPlace: {
    reference: [
      "transitionId",
      "oldPlaceId",
      "oldEndpoint.placeId",
      "oldEndpoint.componentInstanceId",
      "oldEndpoint.portPlaceId",
      "newPlaceId",
      "newEndpoint.placeId",
      "newEndpoint.componentInstanceId",
      "newEndpoint.portPlaceId",
      "targetComponentId",
    ],
    created: [],
  },
  addType: {
    reference: ["targetComponentId"],
    created: ["id", "elements[].elementId"],
  },
  updateType: { reference: ["typeId", "targetComponentId"], created: [] },
  removeType: { reference: ["typeId", "targetComponentId"], created: [] },
  addTypeElement: {
    reference: ["typeId", "targetComponentId"],
    created: ["element.elementId"],
  },
  updateTypeElement: {
    reference: ["typeId", "elementId", "targetComponentId"],
    created: [],
  },
  removeTypeElement: {
    reference: ["typeId", "elementId", "targetComponentId"],
    created: [],
  },
  moveTypeElement: {
    reference: ["typeId", "elementId", "targetComponentId"],
    created: [],
  },
  addDifferentialEquation: {
    reference: ["colorId", "targetComponentId"],
    created: ["id"],
  },
  updateDifferentialEquation: {
    reference: ["equationId", "update.colorId", "targetComponentId"],
    created: [],
  },
  removeDifferentialEquation: {
    reference: ["equationId", "targetComponentId"],
    created: [],
  },
  addParameter: { reference: ["targetComponentId"], created: ["id"] },
  updateParameter: {
    reference: ["parameterId", "targetComponentId"],
    created: [],
  },
  removeParameter: {
    reference: ["parameterId", "targetComponentId"],
    created: [],
  },
  addScenario: {
    reference: [
      "parameterOverrides{key}",
      "initialState.content{key}",
      "initialState.content.netParameters[].parameterId",
      "initialState.content.places{key}",
    ],
    created: ["id"],
  },
  updateScenario: {
    reference: [
      "scenarioId",
      "update.parameterOverrides{key}",
      "update.initialState.content{key}",
      "update.initialState.content.netParameters[].parameterId",
      "update.initialState.content.places{key}",
    ],
    created: [],
  },
  removeScenario: { reference: ["scenarioId"], created: [] },
  addMetric: { reference: [], created: ["id"] },
  updateMetric: { reference: ["metricId"], created: [] },
  removeMetric: { reference: ["metricId"], created: [] },
  addComponent: {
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
  updateComponent: {
    reference: ["componentId", "update.implements[]"],
    created: [],
  },
  removeComponent: { reference: ["componentId"], created: [] },
  addComponentInstance: {
    reference: [
      "component.id",
      "parameterValues{key}",
      "implementation.id",
      "targetComponentId",
    ],
    created: ["id"],
  },
  updateComponentInstance: {
    reference: [
      "instanceId",
      "update.component.id",
      "update.parameterValues{key}",
      "update.implementation.id",
      "targetComponentId",
    ],
    created: [],
  },
  updateComponentInstancePosition: {
    reference: ["instanceId", "targetComponentId"],
    created: [],
  },
  removeComponentInstance: {
    reference: ["instanceId", "targetComponentId"],
    created: [],
  },
  addFusion: {
    reference: [
      "members[].placeId",
      "members[].componentInstanceId",
      "members[].portPlaceId",
      "targetComponentId",
    ],
    created: ["id"],
  },
  updateFusion: { reference: ["fusionId", "targetComponentId"], created: [] },
  removeFusion: { reference: ["fusionId", "targetComponentId"], created: [] },
  addFusionMember: {
    reference: [
      "fusionId",
      "member.placeId",
      "member.componentInstanceId",
      "member.portPlaceId",
      "targetComponentId",
    ],
    created: [],
  },
  removeFusionMember: {
    reference: [
      "fusionId",
      "member.placeId",
      "member.componentInstanceId",
      "member.portPlaceId",
      "targetComponentId",
    ],
    created: [],
  },
  replaceFusionMember: {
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
  setImplementation: {
    reference: ["interfaceId", "implementationId"],
    created: [],
  },
  deleteItemsByIds: {
    reference: ["items[].id", "targetComponentId"],
    created: [],
    arcId: ["items[].id"],
  },
  commitNodePositions: {
    reference: ["commits[].id", "targetComponentId"],
    created: [],
  },
  applyAutoLayout: { reference: [], created: [] },
  getLatestNetDefinition: { reference: [], created: [] },
  getNetCompilationErrors: { reference: [], created: [] },
  setNetTitle: { reference: [], created: [] },
  readPetrinautDoc: { reference: [], created: [] },
  createExperiment: {
    reference: ["scenarioId", "metricIds[]", "execution.objectiveMetricId"],
    created: [],
  },
  [brunchTools.draftPetrinautExperiment]: {
    reference: [
      "experiment.scenarioId",
      "experiment.metricIds[]",
      "experiment.execution.objectiveMetricId",
      "unsupported[].reportedByMetricId",
    ],
    created: [],
  },
};

describe("the ID positions the walk reads from each tool's schema", () => {
  test("cover every mounted tool", () => {
    expect(Object.keys(expectedPositions).sort()).toEqual(
      [
        ...Object.keys(petrinautAiTools),
        brunchTools.draftPetrinautExperiment,
      ].sort(),
    );
  });

  test.each(Object.entries(expectedPositions))(
    "%s: references and created IDs are the expected positions",
    (toolName, expected) => {
      const positions = elementIdPositionsOf(toolName);
      const pathsOf = (role: string, form: string) =>
        positions
          .filter(
            (position) => position.role === role && position.form === form,
          )
          .map(({ path }) => path);
      expect({
        reference: pathsOf("reference", "id"),
        created: pathsOf("created", "id"),
        arcId: pathsOf("reference", "arcId"),
      }).toEqual({
        reference: expected.reference,
        created: expected.created,
        arcId: expected.arcId ?? [],
      });
      expect(pathsOf("created", "arcId")).toEqual([]);
    },
  );
});
