import { describe, expect, it } from "vitest";

import { compileFlowDefinition } from "@local/flow-petri-net/compile-flow-definition";

import { initializeFlow } from "./initialize-flow.js";

import type { EntityId } from "@blockprotocol/type-system";
import type {
  FlowDefinition,
  StepInputSource,
} from "@local/hash-isomorphic-utils/flows/types";

const definitionWith = (selector: StepInputSource): FlowDefinition => ({
  name: "Classify",
  description: "",
  inputs: [
    { name: "selector", payloadKind: "Text", array: false, required: true },
  ],
  steps: [
    {
      kind: "action",
      stepId: "source",
      actionDefinitionId: "classify",
      description: "",
      inputs: {
        text: { kind: "constant", payload: { kind: "Text", value: "example" } },
        categories: {
          kind: "constant",
          payload: { kind: "Category", value: [{ name: "A" }, { name: "B" }] },
        },
      },
    },
    {
      kind: "action",
      stepId: "classify",
      actionDefinitionId: "classify",
      description: "",
      inputs: {
        entities: {
          kind: "constant",
          payload: {
            kind: "EntityId",
            value: [
              "00000000-0000-4000-8000-000000000001~00000000-0000-4000-8000-000000000002",
            ],
          },
        },
        categories: {
          kind: "constant",
          payload: { kind: "Category", value: [{ name: "A" }, { name: "B" }] },
        },
        entityProperties: selector,
      },
    },
  ],
  outputs: [],
});

const start = (flowDefinition: FlowDefinition) =>
  initializeFlow({
    flowDefinition,
    flowDefinitionEntityId:
      "00000000-0000-4000-8000-000000000001~00000000-0000-4000-8000-000000000003" as EntityId,
    flowInputs: { selector: { kind: "Text", value: "*" } },
    name: "Classify",
    temporalWorkflowId: "test",
  });

describe("executing a flow without save-time validation", () => {
  it.each<StepInputSource>([
    { kind: "flow-input", inputName: "selector" },
    { kind: "step-output", stepId: "source", outputName: "category" },
  ])(
    "rejects $kind property selectors before any actions can run",
    async (selector) => {
      const definition = definitionWith(selector);
      for (const steps of [
        definition.steps,
        [
          {
            kind: "for-each" as const,
            stepId: "each",
            description: "",
            over: {
              kind: "constant" as const,
              payload: { kind: "Text" as const, value: ["item"] },
            },
            steps: definition.steps,
            collect: {
              stepId: "classify",
              outputName: "category",
              as: "categories",
            },
          },
        ],
      ]) {
        const flow = { ...definition, steps };
        expect(() => start(flow)).toThrow("saved constant");
        await expect(
          compileFlowDefinition(flow, { layout: false }),
        ).rejects.toThrow("saved constant");
      }
    },
  );

  it.each([
    "*",
    "https://example.com/types/property-type/contact-email/ https://example.com/types/property-type/name/",
  ])(
    "preserves the saved selector %s instead of the runtime input",
    async (value) => {
      const definition = definitionWith({
        kind: "constant",
        payload: { kind: "Text", value },
      });
      const flow = start(definition);
      const step = flow.steps[1];
      expect(step?.kind === "action" && step.inputs).toContainEqual({
        inputName: "entityProperties",
        payload: { kind: "Text", value },
      });
      await expect(
        compileFlowDefinition(definition, { layout: false }),
      ).resolves.toBeDefined();
    },
  );
});
