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

const flow = defineFlow(
  {
    flowDefinitionId: "00000000-0000-4000-8000-000000002398",
    name: "Classify seeded Docs",
    description:
      "Classify each tagged Doc, collect the categories, and branch on whether it is an invoice",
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
            entityProperties: constant("Text", title),
            categories: constant("Category", [
              {
                name: "Invoice",
                description: "A bill for goods or services, with an amount due",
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

        scope.step("isInvoice", actions.if, {
          description: "Is it an invoice?",
          inputs: {
            value: classified.outputs.category,
            condition: isInvoice,
          },
        });

        return classified.outputs.category;
      },
    });

    return { outputs: { categories } };
  },
);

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
  name: "Classify each Doc and branch on its category",
  purpose:
    "Classifies each seeded Doc with a real decision model inside a for-each, collects the category names as given, and checks the category with an If step.",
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
      flow,
      inputs,
      expect: {
        outputs: { categories },
        steps: {
          "classify~0": { outputs: { category: "Invoice" } },
          "classify~1": { outputs: { category: "Recipe" } },
          "classify~2": { outputs: { category: "Meeting notes" } },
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
        },
      },
    },
  ],
});
