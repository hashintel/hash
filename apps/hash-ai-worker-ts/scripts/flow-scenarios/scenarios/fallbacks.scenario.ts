import { typedActionDefinitions as actions } from "@local/hash-isomorphic-utils/flows/action-definitions";
import {
  defineFlow,
  flowInput,
} from "@local/hash-isomorphic-utils/flows/define-flow";

import { defineScenario } from "../scenario.js";

import type {
  FlowDefinitionWithId,
  Payload,
  StepDefinition,
} from "@local/hash-isomorphic-utils/flows/types";

/*
 * Persisting no proposed entities writes nothing and calls no paid service, and a flow of integration actions alone
 * runs on the integration worker, which doesn't ask a model to name the run. Stored outputs can't be compared exactly,
 * so whether each step ran or was skipped shows which value it took.
 */
const defined = defineFlow(
  {
    flowDefinitionId: "00000000-0000-4000-8000-000000002484",
    name: "Fallbacks run",
    description:
      "Steps whose input falls back to another flow input when its own isn't given",
    inputs: {
      given: flowInput("ProposedEntity", { array: true, required: false }),
      backup: flowInput("ProposedEntity", { array: true, required: false }),
      never: flowInput("ProposedEntity", { array: true, required: false }),
    },
  },
  ({ inputs, step }) => {
    /* `defineFlow` can't make a fallback, so these skip when their value is missing, and get their fallbacks below. */
    step("withBackup", actions.persistIntegrationEntities, {
      description: "Persist the given entities, or else the backup",
      inputs: { proposedEntities: inputs.given.orSkip() },
    });

    step("withNever", actions.persistIntegrationEntities, {
      description: "Persist the given entities, or else ones never given",
      inputs: { proposedEntities: inputs.given.orSkip() },
    });

    return { outputs: {} };
  },
);

const fallbacks: Record<string, string> = {
  withBackup: "backup",
  withNever: "never",
};

const flow: FlowDefinitionWithId = {
  ...defined,
  flowDefinition: {
    ...defined.flowDefinition,
    steps: defined.flowDefinition.steps.map((step): StepDefinition =>
      step.kind === "action"
        ? {
            ...step,
            inputs: {
              proposedEntities: {
                kind: "fallback",
                primary: { kind: "flow-input", inputName: "given" },
                fallback: {
                  kind: "flow-input",
                  inputName: fallbacks[step.stepId]!,
                },
              },
            },
          }
        : step,
    ),
  },
};

/* Proposed entities are typed as stored, but activities take an unstored value as it is (see `resolvePayloadValue`). */
const none = { kind: "ProposedEntity", value: [] } as unknown as Payload;

export const scenario = defineScenario({
  name: "Fallbacks for missing inputs",
  purpose:
    "Runs a step on its input's value when it's given, even an empty list, on its fallback when the value isn't given, and skips it when neither is.",
  runs: [
    {
      flow,
      inputs: { given: none, backup: none },
      expect: {
        steps: {
          withBackup: { status: "COMPLETED" },
          withNever: { status: "COMPLETED" },
        },
      },
    },
    {
      flow,
      inputs: { backup: none },
      expect: {
        steps: {
          withBackup: { status: "COMPLETED" },
          withNever: { status: "SKIPPED" },
        },
      },
    },
  ],
});
