import { describe, expect, expectTypeOf, it } from "vitest";

import { typedActionDefinitions as actions } from "./action-definitions.js";
import {
  type ConnectionProblem,
  type ConnectionSource,
  type ConnectionTarget,
  canConnect,
} from "./can-connect.js";
import {
  type AddStep,
  constant,
  defineFlow,
  flowInput,
  type InputAccepts,
  type Ref,
} from "./define-flow.js";
import { allPayloadKinds } from "./types.js";

import type { BaseUrl, VersionedUrl } from "@blockprotocol/type-system";

/**
 * One table of connections, checked against both halves of the connection rule: `canConnect` at runtime,
 * and the builder's `Ref` types at compile time (`TypeLevelResults` below).
 */
const connectionCases = [
  {
    name: "same kind, singular, required",
    source: { payloadKind: "Text", array: false, required: true },
    target: { oneOfPayloadKinds: ["Text"], array: false, required: true },
    wrap: false,
    skip: false,
    problem: null,
  },
  {
    name: "one of several accepted kinds",
    source: { payloadKind: "FormattedText", array: false, required: true },
    target: {
      oneOfPayloadKinds: ["FormattedText", "EntityId"],
      array: false,
      required: true,
    },
    wrap: false,
    skip: false,
    problem: null,
  },
  {
    name: "optional value into an optional input",
    source: { payloadKind: "Text", array: false, required: false },
    target: { oneOfPayloadKinds: ["Text"], array: false, required: false },
    wrap: false,
    skip: false,
    problem: null,
  },
  {
    name: "required value into an optional input",
    source: { payloadKind: "Text", array: false, required: true },
    target: { oneOfPayloadKinds: ["Text"], array: false, required: false },
    wrap: false,
    skip: false,
    problem: null,
  },
  {
    name: "arrays",
    source: { payloadKind: "VersionedUrl", array: true, required: true },
    target: {
      oneOfPayloadKinds: ["VersionedUrl"],
      array: true,
      required: true,
    },
    wrap: false,
    skip: false,
    problem: null,
  },
  {
    name: "wrapped singular into an array input",
    source: { payloadKind: "VersionedUrl", array: false, required: true },
    target: {
      oneOfPayloadKinds: ["VersionedUrl"],
      array: true,
      required: true,
    },
    wrap: true,
    skip: false,
    problem: null,
  },
  {
    name: "wrong kind",
    source: { payloadKind: "FormattedText", array: false, required: true },
    target: { oneOfPayloadKinds: ["Text"], array: false, required: true },
    wrap: false,
    skip: false,
    problem: "payloadKind",
  },
  {
    name: "optional value into a required input",
    source: { payloadKind: "FormattedText", array: false, required: false },
    target: {
      oneOfPayloadKinds: ["FormattedText"],
      array: false,
      required: true,
    },
    wrap: false,
    skip: false,
    problem: "optionalToRequired",
  },
  {
    name: "array into a singular input",
    source: { payloadKind: "ProposedEntity", array: true, required: true },
    target: {
      oneOfPayloadKinds: ["ProposedEntity"],
      array: false,
      required: true,
    },
    wrap: false,
    skip: false,
    problem: "arrayToSingular",
  },
  {
    name: "unwrapped singular into an array input",
    source: { payloadKind: "VersionedUrl", array: false, required: true },
    target: {
      oneOfPayloadKinds: ["VersionedUrl"],
      array: true,
      required: true,
    },
    wrap: false,
    skip: false,
    problem: "singularToArray",
  },
  {
    name: "wrapping an array",
    source: { payloadKind: "VersionedUrl", array: true, required: true },
    target: {
      oneOfPayloadKinds: ["VersionedUrl"],
      array: true,
      required: true,
    },
    wrap: true,
    skip: false,
    problem: "wrapOnArray",
  },
  {
    name: "optional value into a required input, skipping the step when missing",
    source: { payloadKind: "FormattedText", array: false, required: false },
    target: {
      oneOfPayloadKinds: ["FormattedText"],
      array: false,
      required: true,
    },
    wrap: false,
    skip: true,
    problem: null,
  },
] as const satisfies readonly {
  name: string;
  source: ConnectionSource;
  target: ConnectionTarget;
  wrap: boolean;
  skip: boolean;
  problem: ConnectionProblem | null;
}[];

type ConnectionCases = typeof connectionCases;

/**
 * Whether the builder accepts a ref of the source's shape for an input of the target's shape. Wrapping is
 * only available on singular refs (`Ref["wrap"]` requires `this: Ref<K, false, R>`), and `orSkip()` makes a
 * ref count as always present.
 */
type BuilderAccepts<
  Source extends ConnectionSource,
  Target extends ConnectionTarget,
  Wrap extends boolean,
  Skip extends boolean,
> = Wrap extends true
  ? Source["array"] extends true
    ? false
    : AcceptsRef<Source, Target, true, Skip>
  : AcceptsRef<Source, Target, Source["array"], Skip>;

type AcceptsRef<
  Source extends ConnectionSource,
  Target extends ConnectionTarget,
  Array extends boolean,
  Skip extends boolean,
> =
  Ref<
    Source["payloadKind"],
    Array,
    Skip extends true ? true : Source["required"]
  > extends InputAccepts<{
    name: "";
    oneOfPayloadKinds: Target["oneOfPayloadKinds"];
    array: Target["array"];
    required: Target["required"];
  }>
    ? true
    : false;

type ConnectionCase = ConnectionCases[number];

type TypeLevelResults<Cases extends readonly ConnectionCase[]> = {
  [I in keyof Cases]: Cases[I] extends ConnectionCase
    ? BuilderAccepts<
        Cases[I]["source"],
        Cases[I]["target"],
        Cases[I]["wrap"],
        Cases[I]["skip"]
      >
    : never;
};

type ExpectedResults<Cases extends readonly ConnectionCase[]> = {
  [I in keyof Cases]: Cases[I] extends ConnectionCase
    ? Cases[I]["problem"] extends null
      ? true
      : false
    : never;
};

type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;

/* Fails to compile if the builder's types disagree with the table. */
const typeLevelResultsMatch: Equals<
  TypeLevelResults<ConnectionCases>,
  ExpectedResults<ConnectionCases>
> = true;

describe("the connection rule", () => {
  it("has type-level results that match the table", () => {
    expect(typeLevelResultsMatch).toBe(true);
  });

  for (const { name, source, target, wrap, skip, problem } of connectionCases) {
    it(`canConnect: ${name}`, () => {
      const check = canConnect({
        source,
        target,
        wrap,
        skipWhenMissing: skip,
      });

      expect(check.ok ? null : check.problem).toBe(problem);
    });
  }
});

describe("defineFlow", () => {
  const defineResearchFlow = () =>
    defineFlow(
      {
        flowDefinitionId: "research",
        name: "Research",
        description: "Research and persist entities",
        inputs: {
          prompt: flowInput("Text", { label: "Research guidance" }),
          entityTypeIds: flowInput("VersionedUrl", { array: true }),
          draft: flowInput("Boolean", { required: false }),
        },
      },
      ({ inputs, step }) => {
        const research = step("research", actions.researchEntities, {
          description: "Research entities",
          inputs: {
            prompt: inputs.prompt,
            entityTypeIds: inputs.entityTypeIds,
          },
        });

        const persist = step("persist", actions.persistEntities, {
          description: "Persist entities",
          inputs: {
            proposedEntities: research.outputs.proposedEntities.consume(),
            draft: inputs.draft.read(),
          },
        });

        return { outputs: { persisted: persist.outputs.persistedEntities } };
      },
    );

  it("serializes connections as sources", () => {
    const { flowDefinition } = defineResearchFlow();

    expect(flowDefinition.steps[1]).toEqual({
      kind: "action",
      stepId: "persist",
      actionDefinitionId: "persistEntities",
      description: "Persist entities",
      inputs: {
        proposedEntities: {
          kind: "step-output",
          stepId: "research",
          outputName: "proposedEntities",
          access: "consume",
        },
        draft: { kind: "flow-input", inputName: "draft", access: "read" },
      },
    });

    expect(flowDefinition.outputs).toEqual([
      {
        name: "persisted",
        stepId: "persist",
        outputName: "persistedEntities",
      },
    ]);

    expect(flowDefinition.inputs[0]).toEqual({
      name: "prompt",
      payloadKind: "Text",
      array: false,
      required: true,
      label: "Research guidance",
    });
  });

  it("rejects incompatible connections at compile time", () => {
    defineFlow(
      {
        flowDefinitionId: "invalid",
        name: "Invalid",
        description: "Connections the types reject",
        inputs: { question: flowInput("Text") },
      },
      ({ inputs, step }) => {
        const answer = step("answer", actions.answerQuestion, {
          description: "Answer",
          inputs: { question: inputs.question },
        });

        const shouldThrow = () => {
          step("wrongKind", actions.answerQuestion, {
            description: "",
            // @ts-expect-error -- FormattedText into a Text input
            inputs: { question: answer.outputs.answer },
          });

          step("optionalIntoRequired", actions.answerQuestion, {
            description: "",
            // @ts-expect-error -- `sourceCode` may be missing, `question` is required
            inputs: { question: answer.outputs.sourceCode },
          });

          step("missingInput", actions.persistEntities, {
            description: "",
            // @ts-expect-error -- missing the required `proposedEntities` input
            inputs: {},
          });

          step("unknownInput", actions.answerQuestion, {
            description: "",
            // @ts-expect-error -- `questoin` is not an input of answerQuestion
            inputs: { question: inputs.question, questoin: inputs.question },
          });

          // @ts-expect-error -- "robot" is not an ActorType
          constant("ActorType", "robot");

          // @ts-expect-error -- only singular refs can be wrapped
          constant("VersionedUrl", ["https://example.com/v/1"]).wrap();
        };

        expect(shouldThrow).toBeDefined();

        return { outputs: {} };
      },
    );
  });

  it("reports what the types can't check, such as duplicate step ids", () => {
    expect(() =>
      defineFlow(
        {
          flowDefinitionId: "duplicate",
          name: "Duplicate",
          description: "Two steps with one id",
          inputs: { question: flowInput("Text") },
        },
        ({ inputs, step }) => {
          step("answer", actions.answerQuestion, {
            description: "",
            inputs: { question: inputs.question },
          });
          step("answer", actions.answerQuestion, {
            description: "",
            inputs: { question: inputs.question },
          });

          return { outputs: {} };
        },
      ),
    ).toThrow(/Step id "answer" is used more than once/);
  });

  it("serializes forEach steps, collecting one output per item", () => {
    const { flowDefinition } = defineFlow(
      {
        flowDefinitionId: "for-each",
        name: "For each",
        description: "Summarize each search result",
        inputs: { prompt: flowInput("Text") },
      },
      ({ inputs, step, forEach }) => {
        const queries = step("queries", actions.generateWebQueries, {
          description: "Generate queries",
          inputs: { prompt: inputs.prompt },
        });

        const answers = forEach("answerEach", queries.outputs.queries, {
          description: "Answer each query",
          collectAs: "explanations",
          steps: (query, scope) =>
            scope.step("answer", actions.answerQuestion, {
              description: "Answer the query",
              inputs: { question: query },
            }).outputs.explanation,
        });

        const summary = step("summary", actions.answerQuestion, {
          description: "Summarize the answers",
          inputs: { question: inputs.prompt, context: constant("Text", "") },
        });

        expect(answers.source).toEqual({
          kind: "step-output",
          stepId: "answerEach",
          outputName: "explanations",
        });

        return { outputs: { summary: summary.outputs.explanation } };
      },
    );

    expect(flowDefinition.steps[1]).toEqual({
      kind: "for-each",
      stepId: "answerEach",
      description: "Answer each query",
      over: {
        kind: "step-output",
        stepId: "queries",
        outputName: "queries",
      },
      steps: [
        {
          kind: "action",
          stepId: "answer",
          actionDefinitionId: "answerQuestion",
          description: "Answer the query",
          inputs: { question: { kind: "item" } },
        },
      ],
      collect: {
        stepId: "answer",
        outputName: "explanation",
        as: "explanations",
      },
    });
  });

  it("rejects an item used outside its own forEach", () => {
    expect(() =>
      defineFlow(
        {
          flowDefinitionId: "leaked-item",
          name: "Leaked item",
          description: "Uses an item outside its forEach",
          inputs: { prompt: flowInput("Text") },
        },
        ({ inputs, step, forEach }) => {
          const queries = step("queries", actions.generateWebQueries, {
            description: "",
            inputs: { prompt: inputs.prompt },
          });

          const leakedItems: Ref<"Text", false, true>[] = [];

          forEach("each", queries.outputs.queries, {
            description: "",
            collectAs: "answers",
            steps: (query, scope) => {
              /* A for-each step can't contain another yet (FE-1904). */
              expectTypeOf(scope).not.toHaveProperty("forEach");

              leakedItems.push(query);

              return scope.step("answer", actions.answerQuestion, {
                description: "",
                inputs: { question: query },
              }).outputs.explanation;
            },
          });

          step("leaked", actions.answerQuestion, {
            description: "",
            inputs: { question: leakedItems[0]! },
          });

          return { outputs: {} };
        },
      ),
    ).toThrow(/uses the item of a forEach step it is not directly inside/);
  });
});

describe("steps of actions with derived kinds", () => {
  /*
   * `defineFlow` validates a flow against the codebase's action definitions, so steps of these test actions are
   * checked by the compiler rather than run.
   */
  const filterAction = {
    actionDefinitionId: "filter",
    inputs: [
      {
        name: "items",
        oneOfPayloadKinds: allPayloadKinds,
        array: true,
        required: true,
      },
    ],
    outputs: [
      { name: "matches", kindFrom: "items", array: true, required: true },
    ],
  } as const;

  const findAction = {
    actionDefinitionId: "find",
    inputs: [
      {
        name: "items",
        oneOfPayloadKinds: allPayloadKinds,
        array: true,
        required: true,
      },
      { name: "fallback", kindFrom: "items", array: false, required: false },
    ],
    outputs: [
      { name: "match", kindFrom: "items", array: false, required: false },
    ],
  } as const;

  const pickIfGivenAction = {
    actionDefinitionId: "pickIfGiven",
    inputs: [
      {
        name: "items",
        oneOfPayloadKinds: allPayloadKinds,
        array: true,
        required: false,
      },
    ],
    outputs: [
      { name: "first", kindFrom: "items", array: false, required: false },
    ],
  } as const;

  const typeChecks = (
    step: AddStep,
    entities: Ref<"PersistedEntityMetadata", true, true>,
    maybeEntities: Ref<"PersistedEntityMetadata", true, false>,
    entity: Ref<"PersistedEntityMetadata", false, true>,
    text: Ref<"Text", false, true>,
  ) => {
    const filtered = step("filter", filterAction, {
      description: "",
      inputs: { items: entities },
    });

    const matchesHasItemsKind: Equals<
      typeof filtered.outputs.matches,
      Ref<"PersistedEntityMetadata", true, true>
    > = true;

    const found = step("find", findAction, {
      description: "",
      inputs: { items: filtered.outputs.matches, fallback: entity },
    });

    const matchHasItemsKind: Equals<
      typeof found.outputs.match,
      Ref<"PersistedEntityMetadata", false, false>
    > = true;

    step("mismatchedFallback", findAction, {
      description: "",
      // @ts-expect-error -- `fallback` must have the kind of `items`
      inputs: { items: entities, fallback: text },
    });

    step("unknownInput", filterAction, {
      description: "",
      // @ts-expect-error -- `item` is not an input of filter
      inputs: { items: entities, item: entity },
    });

    step("missingItems", filterAction, {
      description: "",
      // @ts-expect-error -- missing the required `items` input
      inputs: {},
    });

    const picked = step("pick", pickIfGivenAction, {
      description: "",
      inputs: { items: maybeEntities },
    });

    const firstHasItemsKind: Equals<
      typeof picked.outputs.first,
      Ref<"PersistedEntityMetadata", false, false>
    > = true;

    step("unconnectedKindSource", pickIfGivenAction, {
      description: "",
      // @ts-expect-error -- `items` is optional, but `first` takes its kind from it, so it must be connected
      inputs: {},
    });

    return [
      matchesHasItemsKind,
      matchHasItemsKind,
      firstHasItemsKind,
      found,
      picked,
    ];
  };

  it("type outputs and inputs with derived kinds by the kind connected", () => {
    expect(typeChecks).toBeDefined();
  });
});

describe("Filter List and If steps", () => {
  const companyType =
    "https://example.com/types/entity-type/company/v/1" as VersionedUrl;

  it("filter a list and pass the matching items on", () => {
    const { flowDefinition } = defineFlow(
      {
        flowDefinitionId: "research-companies",
        name: "Research companies",
        description: "Research entities and persist the companies",
        inputs: {
          prompt: flowInput("Text"),
          entityTypeIds: flowInput("VersionedUrl", { array: true }),
        },
      },
      ({ inputs, step }) => {
        const research = step("research", actions.researchEntities, {
          description: "Research entities",
          inputs: {
            prompt: inputs.prompt,
            entityTypeIds: inputs.entityTypeIds,
          },
        });

        const companies = step("companies", actions.filterList, {
          description: "Keep the companies",
          inputs: {
            items: research.outputs.proposedEntities.consume(),
            condition: constant("FilterCondition", {
              kind: "all",
              conditions: [
                {
                  kind: "condition",
                  subject: { kind: "entityType" },
                  operator: "isOfType",
                  value: { kind: "VersionedUrl", value: companyType },
                },
              ],
            }),
          },
        });

        expectTypeOf(companies.outputs.matching).toEqualTypeOf<
          Ref<"ProposedEntity", true, true>
        >();

        const persist = step("persist", actions.persistEntities, {
          description: "Persist the companies",
          inputs: { proposedEntities: companies.outputs.matching },
        });

        return { outputs: { persisted: persist.outputs.persistedEntities } };
      },
    );

    expect(flowDefinition.steps[2]).toMatchObject({
      actionDefinitionId: "persistEntities",
      inputs: {
        proposedEntities: {
          kind: "step-output",
          stepId: "companies",
          outputName: "matching",
        },
      },
    });
  });

  it("keep the top items of a filtered list, by Filter List, Order By and Take First", () => {
    const marketCapUrl =
      "https://example.com/types/property-type/market-cap/" as BaseUrl;

    const { flowDefinition } = defineFlow(
      {
        flowDefinitionId: "top-companies",
        name: "Top companies",
        description: "Persist the ten companies with the largest market cap",
        inputs: {
          prompt: flowInput("Text"),
          entityTypeIds: flowInput("VersionedUrl", { array: true }),
        },
      },
      ({ inputs, step }) => {
        const research = step("research", actions.researchEntities, {
          description: "Research entities",
          inputs: {
            prompt: inputs.prompt,
            entityTypeIds: inputs.entityTypeIds,
          },
        });

        const companies = step("companies", actions.filterList, {
          description: "Keep the companies",
          inputs: {
            items: research.outputs.proposedEntities.consume(),
            condition: constant("FilterCondition", {
              kind: "all",
              conditions: [
                {
                  kind: "condition",
                  subject: { kind: "entityType" },
                  operator: "isOfType",
                  value: { kind: "VersionedUrl", value: companyType },
                },
              ],
            }),
          },
        });

        const byMarketCap = step("byMarketCap", actions.orderBy, {
          description: "Sort the companies by market cap, largest first",
          inputs: {
            items: companies.outputs.matching,
            sortBy: constant("SortKey", {
              subject: {
                kind: "entityProperty",
                propertyTypeBaseUrl: marketCapUrl,
                payloadKind: "Number",
              },
              direction: "descending",
            }),
          },
        });

        expectTypeOf(byMarketCap.outputs.items).toEqualTypeOf<
          Ref<"ProposedEntity", true, true>
        >();

        const top = step("top", actions.takeFirst, {
          description: "Keep the first ten",
          inputs: {
            items: byMarketCap.outputs.items,
            count: constant("Number", 10),
          },
        });

        expectTypeOf(top.outputs.items).toEqualTypeOf<
          Ref<"ProposedEntity", true, true>
        >();

        const persist = step("persist", actions.persistEntities, {
          description: "Persist the top companies",
          inputs: { proposedEntities: top.outputs.items },
        });

        return { outputs: { persisted: persist.outputs.persistedEntities } };
      },
    );

    expect(flowDefinition.steps.slice(2, 4)).toMatchObject([
      {
        actionDefinitionId: "orderBy",
        inputs: {
          items: {
            kind: "step-output",
            stepId: "companies",
            outputName: "matching",
          },
        },
      },
      {
        actionDefinitionId: "takeFirst",
        inputs: {
          items: {
            kind: "step-output",
            stepId: "byMarketCap",
            outputName: "items",
          },
          count: { kind: "constant", payload: { kind: "Number", value: 10 } },
        },
      },
    ]);
  });

  it("branch on how many items a list has, by Aggregate and If", () => {
    const { flowDefinition } = defineFlow(
      {
        flowDefinitionId: "many-companies",
        name: "Many companies",
        description: "Check whether research found more than ten entities",
        inputs: {
          prompt: flowInput("Text"),
          entityTypeIds: flowInput("VersionedUrl", { array: true }),
        },
      },
      ({ inputs, step }) => {
        const research = step("research", actions.researchEntities, {
          description: "Research entities",
          inputs: {
            prompt: inputs.prompt,
            entityTypeIds: inputs.entityTypeIds,
          },
        });

        const counted = step("count", actions.aggregate, {
          description: "Count the entities",
          inputs: {
            items: research.outputs.proposedEntities,
            aggregation: constant("Aggregation", { operation: "count" }),
          },
        });

        expectTypeOf(counted.outputs.result).toEqualTypeOf<
          Ref<"Number", false, false>
        >();

        const isMany = step("isMany", actions.if, {
          description: "Check for more than ten",
          inputs: {
            value: counted.outputs.result.orSkip(),
            condition: constant("FilterCondition", {
              kind: "all",
              conditions: [
                {
                  kind: "condition",
                  subject: { kind: "input", payloadKind: "Number" },
                  operator: "greaterThan",
                  value: { kind: "Number", value: 10 },
                },
              ],
            }),
          },
        });

        expectTypeOf(isMany.outputs.true).toEqualTypeOf<
          Ref<"Number", false, false>
        >();

        return { outputs: {} };
      },
    );

    expect(flowDefinition.steps.slice(1)).toMatchObject([
      {
        actionDefinitionId: "aggregate",
        inputs: {
          aggregation: {
            kind: "constant",
            payload: { kind: "Aggregation", value: { operation: "count" } },
          },
        },
      },
      {
        actionDefinitionId: "if",
        inputs: {
          value: {
            kind: "step-output",
            stepId: "count",
            outputName: "result",
            whenMissing: "skip",
          },
        },
      },
    ]);
  });

  it("run the steps after an If step only on the branch it takes", () => {
    const { flowDefinition } = defineFlow(
      {
        flowDefinitionId: "answer-questions",
        name: "Answer questions",
        description: "Answer the input if it's a question",
        inputs: { text: flowInput("Text") },
      },
      ({ inputs, step }) => {
        const isQuestion = step("isQuestion", actions.if, {
          description: "Check for a question",
          inputs: {
            value: inputs.text,
            condition: constant("FilterCondition", {
              kind: "all",
              conditions: [
                {
                  kind: "condition",
                  subject: { kind: "input", payloadKind: "Text" },
                  operator: "endsWith",
                  value: { kind: "Text", value: "?" },
                },
              ],
            }),
          },
        });

        expectTypeOf(isQuestion.outputs.true).toEqualTypeOf<
          Ref<"Text", false, false>
        >();

        step("answer", actions.answerQuestion, {
          description: "Answer the question",
          inputs: { question: isQuestion.outputs.true.orSkip() },
        });

        return { outputs: {} };
      },
    );

    expect(flowDefinition.steps[1]).toMatchObject({
      inputs: {
        question: {
          kind: "step-output",
          stepId: "isQuestion",
          outputName: "true",
          whenMissing: "skip",
        },
      },
    });
  });

  it("require a branch of an If step to be skipped when it isn't taken", () => {
    const typeChecks = (step: AddStep, text: Ref<"Text", false, true>) => {
      const isQuestion = step("isQuestion", actions.if, {
        description: "",
        inputs: {
          value: text,
          condition: constant("FilterCondition", {
            kind: "all",
            conditions: [
              {
                kind: "condition",
                subject: { kind: "input", payloadKind: "Text" },
                operator: "isNotEmpty",
              },
            ],
          }),
        },
      });

      step("answer", actions.answerQuestion, {
        description: "",
        // @ts-expect-error -- `true` is missing when the value doesn't match
        inputs: { question: isQuestion.outputs.true },
      });
    };

    expect(typeChecks).toBeDefined();
  });
});

describe("Read Entity steps", () => {
  const emailUrl = "https://example.com/types/property-type/email/" as BaseUrl;
  const personType =
    "https://example.com/types/entity-type/person/v/1" as VersionedUrl;
  const email = constant("EntityProperty", {
    kind: "entityProperty",
    propertyTypeBaseUrl: emailUrl,
  });

  it("type the value read by the kind given to T, and save it on the step", () => {
    const { flowDefinition } = defineFlow(
      {
        flowDefinitionId: "email-people",
        name: "Email people",
        description: "Read each person's email address and use it",
        inputs: {},
      },
      ({ step, forEach }) => {
        const people = step("people", actions.queryEntities, {
          description: "Find people",
          inputs: {
            query: constant("EntityQuery", {
              filter: {
                equal: [
                  { path: ["type", "versionedUrl"] },
                  { parameter: personType },
                ],
              },
            }),
          },
        });

        const explanations = forEach("eachPerson", people.outputs.entities, {
          description: "For each person",
          collectAs: "explanations",
          steps: (person, scope) => {
            const address = scope.step("email", actions.readEntity, {
              description: "Read their email address",
              inputs: { entityId: person, property: email },
              typeArguments: { T: "Text" },
            });

            expectTypeOf(address.outputs.value).toEqualTypeOf<
              Ref<"Text", false, false>
            >();

            return scope.step("answer", actions.answerQuestion, {
              description: "Answer a question about it",
              inputs: { question: address.outputs.value.orSkip() },
            }).outputs.explanation;
          },
        });

        return { outputs: { explanations } };
      },
    );

    expect(flowDefinition.steps[1]).toMatchObject({
      kind: "for-each",
      steps: [
        {
          stepId: "email",
          inputs: { entityId: { kind: "item" } },
          typeArguments: { T: "Text" },
        },
        {
          stepId: "answer",
          inputs: {
            question: {
              kind: "step-output",
              stepId: "email",
              outputName: "value",
              whenMissing: "skip",
            },
          },
        },
      ],
    });
  });

  it("reject a step without a kind T allows, and passing the value read to an input of another kind, or without skipping when it's missing", () => {
    const typeChecks = (
      step: AddStep,
      person: Ref<"EntityId", false, true>,
    ) => {
      // @ts-expect-error -- T needs a kind
      step("untyped", actions.readEntity, {
        description: "",
        inputs: { entityId: person, property: email },
      });

      step("duration", actions.readEntity, {
        description: "",
        inputs: { entityId: person, property: email },
        // @ts-expect-error -- T can't be a Duration
        typeArguments: { T: "Duration" },
      });

      step("unknownTypeArg", actions.readEntity, {
        description: "",
        inputs: { entityId: person, property: email },
        // @ts-expect-error -- readEntity has no type parameter U
        typeArguments: { T: "Text", U: "Number" },
      });

      step("unexpectedTypeArgs", actions.answerQuestion, {
        description: "",
        inputs: { question: constant("Text", "hi") },
        // @ts-expect-error -- answerQuestion has no type parameters
        typeArguments: { T: "Text" },
      });

      const age = step("age", actions.readEntity, {
        description: "",
        inputs: { entityId: person, property: email },
        typeArguments: { T: "Number" },
      });

      step("answerWithNumber", actions.answerQuestion, {
        description: "",
        // @ts-expect-error -- the property is read as a Number, and `question` takes Text
        inputs: { question: age.outputs.value.orSkip() },
      });

      const address = step("email", actions.readEntity, {
        description: "",
        inputs: { entityId: person, property: email },
        typeArguments: { T: "Text" },
      });

      step("answerWithoutSkipping", actions.answerQuestion, {
        description: "",
        // @ts-expect-error -- the value is missing when the entity doesn't have the property
        inputs: { question: address.outputs.value },
      });
    };

    expect(typeChecks).toBeDefined();
  });
});
