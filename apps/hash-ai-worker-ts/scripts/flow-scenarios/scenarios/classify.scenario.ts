import { typedActionDefinitions as actions } from "@local/hash-isomorphic-utils/flows/action-definitions";
import {
  constant,
  defineFlow,
  flowInput,
} from "@local/hash-isomorphic-utils/flows/define-flow";
import {
  systemEntityTypes,
  systemPropertyTypes,
} from "@local/hash-isomorphic-utils/ontology-type-ids";

import { defineScenario } from "../scenario.js";

import type {
  FlowDefinitionWithId,
  StepDefinition,
} from "@local/hash-isomorphic-utils/flows/types";

const title = systemPropertyTypes.title.propertyTypeBaseUrl;
const summary = systemPropertyTypes.summary.propertyTypeBaseUrl;

const isInvoice = constant("FilterCondition", {
  kind: "all",
  conditions: [
    {
      kind: "condition",
      subject: { kind: "input", payloadKind: "Text" },
      operator: "equals",
      value: { kind: "Text", value: "Invoice" },
    },
  ],
});

const confidenceAtLeast = (threshold: number) =>
  constant("FilterCondition", {
    kind: "all",
    conditions: [
      {
        kind: "condition",
        subject: { kind: "input", payloadKind: "Number" },
        operator: "greaterThanOrEqual",
        value: { kind: "Number", value: threshold },
      },
    ],
  });

/** `defineFlow` can't draw lines between steps, so they're added to its definition. */
const runAfter: Record<string, StepDefinition["runAfter"]> = {
  isInvoice: [{ stepId: "confident", outputName: "true" }],
  onInvoice: [{ stepId: "isInvoice", outputName: "true" }],
};

const withRunAfter = (steps: StepDefinition[]): StepDefinition[] =>
  steps.map((step) => ({
    ...step,
    ...(runAfter[step.stepId] ? { runAfter: runAfter[step.stepId] } : {}),
    ...(step.kind === "for-each" ? { steps: withRunAfter(step.steps) } : {}),
  }));

/** If conditions must be constants, so each threshold is a flow of its own. */
const defineClassifyFlow = (
  flowDefinitionId: string,
  threshold: number,
): FlowDefinitionWithId => {
  const defined = defineFlow(
    {
      flowDefinitionId,
      name: `Classify run, confident at ${threshold}`,
      description:
        "Classify each tagged Doc, then check the category only when the model is confident enough",
      inputs: { query: flowInput("EntityQuery") },
    },
    ({ inputs, step, forEach }) => {
      const found = step("found", actions.queryEntities, {
        description: "Find the Docs with the run's tag, by title",
        inputs: { query: inputs.query },
      });

      const categories = forEach("eachDoc", found.outputs.entities, {
        description: "For each Doc",
        collectAs: "categories",
        steps: (doc, scope) => {
          const classified = scope.step("classify", actions.classify, {
            description: "What kind of document is it?",
            inputs: {
              entities: doc.wrap(),
              categories: constant("Category", [
                {
                  name: "Invoice",
                  description:
                    "A bill for goods or services, with an amount due",
                },
                {
                  name: "Recipe",
                  description: "How to cook or bake something",
                },
                { name: "Meeting notes" },
                { name: "Other" },
              ]),
            },
          });

          scope.step("confident", actions.if, {
            description: "Is the model confident enough?",
            inputs: {
              value: classified.outputs.confidence,
              condition: confidenceAtLeast(threshold),
            },
          });

          scope.step("isInvoice", actions.if, {
            description: "On Yes: is it an invoice?",
            inputs: {
              value: classified.outputs.category,
              condition: isInvoice,
            },
          });

          scope.step("onInvoice", actions.takeFirst, {
            description: "On the invoice's Yes",
            inputs: { items: doc.wrap(), count: constant("Number", 1) },
          });

          return classified.outputs.category;
        },
      });

      return { outputs: { categories } };
    },
  );

  return {
    ...defined,
    flowDefinition: {
      ...defined.flowDefinition,
      steps: withRunAfter(defined.flowDefinition.steps),
    },
  };
};

const inputs = ({ runTag }: { runTag: string }) => ({
  query: {
    kind: "EntityQuery" as const,
    value: {
      filter: {
        all: [
          {
            equal: [
              { path: ["type", "baseUrl"] },
              { parameter: systemEntityTypes.doc.entityTypeBaseUrl },
            ],
          },
          {
            equal: [{ path: ["properties", summary] }, { parameter: runTag }],
          },
        ],
      },
      sortingPaths: [
        {
          path: ["label"],
          ordering: "ascending" as const,
          nulls: "last" as const,
        },
      ],
    },
  },
});

/** Each Doc's expected category, in the order of their titles. */
const categories = ["Invoice", "Recipe", "Meeting notes"];

export const scenario = defineScenario({
  name: "Classify with an If on its confidence, and an If on its category on that If's path",
  purpose:
    "Classifies each seeded Doc with a real decision model inside a for-each, collects the category names as given, and only checks the category with a second If on the path of a first If on the confidence: on Yes it runs, and on No it and the step on its own Yes are skipped.",
  seed: ({ runTag }) =>
    [
      "Invoice INV-4471: 12 office chairs at €180 each, €2,160 due within 30 days of the delivery date",
      "Lemon drizzle cake: cream 225 g butter with 225 g sugar, beat in 4 eggs, fold in 225 g self-raising flour and bake at 180 °C for 45 minutes",
      "Minutes of the board meeting on 3 March 2026: present Ada, Grace and Alan; agreed to hire two engineers; actions for Ada",
    ].map((name) => ({
      entityTypeId: systemEntityTypes.doc.entityTypeId,
      properties: { [title]: name, [summary]: runTag },
    })),
  runs: [
    {
      flow: defineClassifyFlow("00000000-0000-4000-8000-000000002398", 0.5),
      inputs,
      expect: {
        outputs: { categories },
        steps: {
          "classify~0": { outputs: { category: "Invoice" } },
          "classify~1": { outputs: { category: "Recipe" } },
          "classify~2": { outputs: { category: "Meeting notes" } },
          "confident~0": { absentOutputs: ["false"] },
          "confident~1": { absentOutputs: ["false"] },
          "confident~2": { absentOutputs: ["false"] },
          "isInvoice~0": {
            outputs: { true: "Invoice" },
            absentOutputs: ["false"],
          },
          "isInvoice~1": {
            outputs: { false: "Recipe" },
            absentOutputs: ["true"],
          },
          "isInvoice~2": {
            outputs: { false: "Meeting notes" },
            absentOutputs: ["true"],
          },
          "onInvoice~0": {},
          "onInvoice~1": { status: "SKIPPED" },
          "onInvoice~2": { status: "SKIPPED" },
        },
      },
    },
    {
      /* No confidence reaches 1.1, so every Doc takes the first If's No. */
      flow: defineClassifyFlow("00000000-0000-4000-8000-000000012398", 1.1),
      inputs,
      expect: {
        outputs: { categories },
        steps: {
          "confident~0": { absentOutputs: ["true"] },
          "confident~1": { absentOutputs: ["true"] },
          "confident~2": { absentOutputs: ["true"] },
          "isInvoice~0": { status: "SKIPPED" },
          "isInvoice~1": { status: "SKIPPED" },
          "isInvoice~2": { status: "SKIPPED" },
          "onInvoice~0": { status: "SKIPPED" },
          "onInvoice~1": { status: "SKIPPED" },
          "onInvoice~2": { status: "SKIPPED" },
        },
      },
    },
  ],
});
