import { describe, expect, it } from "vitest";

import { validateBuiltSource } from "./built-sources.js";
import { ftseInvestorsFlow } from "./definitions/ftse-investors-flow-definition.js";
import { goalFlow } from "./definitions/goal-flow-definitions.js";
import { noPersonIdentifierMessage } from "./enrich-person.js";
import { linkEndsMessage, noEntityChangesMessage } from "./entity-steps.js";
import {
  maxEntitiesPerStep,
  maxFlowSteps,
  maxFlowConnections,
} from "./limits.js";
import {
  addStepIdsToDiagnostics,
  type FlowDefinitionDiagnostic,
  formatFlowDefinitionDiagnostics,
  getOutputsAvailableToFlow,
  getValidFlowDefinition,
  validateFlowDefinition,
} from "./validate-flow-definition.js";

import type { EntityQuery, FlowDefinition } from "./types.js";

const baseDefinition = {
  name: "Test",
  description: "A flow for testing validation",
  inputs: [
    { name: "question", payloadKind: "Text", array: false, required: true },
  ],
  steps: [],
  outputs: [],
} satisfies FlowDefinition;

const diagnosticsOf = (flowDefinition: unknown) =>
  validateFlowDefinition(flowDefinition).diagnostics.map(
    ({ severity, code, path }): Omit<FlowDefinitionDiagnostic, "message"> => ({
      severity,
      code,
      path,
    }),
  );

const answerStep = (
  stepId: string,
  inputs: Record<string, unknown> = {
    question: { kind: "flow-input", inputName: "question" },
  },
) => ({
  kind: "action",
  stepId,
  actionDefinitionId: "answerQuestion",
  description: "",
  inputs,
});

describe("validateFlowDefinition", () => {
  it("accepts the definitions the builder produces", () => {
    for (const { flowDefinition } of [goalFlow, ftseInvestorsFlow]) {
      expect(validateFlowDefinition(flowDefinition).diagnostics).toEqual([]);
    }
  });

  it("counts steps across loops before validating any of them", () => {
    const steps = Array.from({ length: maxFlowSteps }, (_, index) =>
      answerStep(String(index)),
    );
    expect(
      validateFlowDefinition({ ...baseDefinition, steps }).diagnostics,
    ).toEqual([]);
    const oversized = validateFlowDefinition({
      ...baseDefinition,
      steps: [{ kind: "for-each", stepId: "loop", description: "", steps }],
    });
    expect(oversized.flowDefinition).toBeNull();
    expect(oversized.diagnostics).toMatchObject([
      { code: "schema", message: expect.stringContaining("steps") },
    ]);
  });

  it("counts repeated lines and both fallback sources towards the connection limit", () => {
    const source = { kind: "flow-input", inputName: "question" };
    const definition = {
      ...baseDefinition,
      steps: [
        answerStep("first"),
        {
          ...answerStep("second", {
            question: { kind: "fallback", primary: source, fallback: source },
          }),
          runAfter: Array.from({ length: maxFlowConnections - 3 }, () => ({
            stepId: "first",
          })),
        },
      ],
    };
    const result = validateFlowDefinition(definition);
    expect(result.flowDefinition).toBeNull();
    expect(result.diagnostics).toMatchObject([
      { code: "schema", message: expect.stringContaining("connections") },
    ]);
  });

  it("reports schema problems without running semantic checks", () => {
    const result = validateFlowDefinition({
      ...baseDefinition,
      steps: [{ kind: "wait" }],
    });

    expect(result.flowDefinition).toBeNull();
    expect(result.diagnostics).toMatchObject([
      { severity: "error", code: "schema", path: ["steps", 0, "kind"] },
    ]);
  });

  it("names a payload kind it doesn't know, without listing those it does", () => {
    const result = validateFlowDefinition({
      ...baseDefinition,
      steps: [
        answerStep("answer", {
          question: {
            kind: "constant",
            payload: { kind: "NotAKind", value: "Personal" },
          },
        }),
      ],
    });

    expect(result.diagnostics).toEqual([
      {
        severity: "error",
        code: "schema",
        message:
          'Values of kind "NotAKind" aren\'t supported by this version of HASH',
        path: ["steps", 0, "inputs", "question", "payload", "kind"],
      },
    ]);
  });

  it("lists at most 20 schema problems, then how many more there are", () => {
    const inputs = Object.fromEntries(
      Array.from({ length: 25 }, (_, index) => [
        `input${index}`,
        { kind: "constant", payload: { kind: "NotAKind", value: index } },
      ]),
    );

    const { diagnostics } = validateFlowDefinition({
      ...baseDefinition,
      steps: [answerStep("answer", inputs)],
    });

    expect(diagnostics).toHaveLength(21);
    expect(diagnostics[19]).toMatchObject({
      path: ["steps", 0, "inputs", "input19", "payload", "kind"],
    });
    expect(diagnostics[20]).toEqual({
      severity: "error",
      code: "schema",
      message: "Not listed: 5 more problems with the definition's shape",
      path: [],
    });
    expect(formatFlowDefinitionDiagnostics(diagnostics.slice(19))).toBe(
      `- steps.0.inputs.input19.payload.kind: Values of kind "NotAKind" aren't supported by this version of HASH\n- Not listed: 5 more problems with the definition's shape`,
    );
  });

  it('rejects "~" in step ids wherever a step is named, which the engine uses to name branch steps', () => {
    expect(
      diagnosticsOf({
        ...baseDefinition,
        steps: [
          answerStep("answer~0", {
            question: { kind: "flow-input", inputName: "question" },
            context: {
              kind: "step-output",
              stepId: "other~0",
              outputName: "explanation",
            },
          }),
          {
            kind: "for-each",
            stepId: "each~0",
            description: "",
            over: { kind: "flow-input", inputName: "question" },
            steps: [],
            collect: { stepId: "answer~1", outputName: "explanation", as: "x" },
          },
        ],
        outputs: [{ name: "answer", stepId: "answer~0", outputName: "answer" }],
      }),
    ).toEqual(
      [
        ["steps", 0, "stepId"],
        ["steps", 0, "inputs", "context", "stepId"],
        ["steps", 1, "stepId"],
        ["steps", 1, "collect", "stepId"],
        ["outputs", 0, "stepId"],
      ].map((path) => ({ severity: "error", code: "schema", path })),
    );
  });

  it("reports every problem at once, each with a path", () => {
    expect(
      diagnosticsOf({
        ...baseDefinition,
        inputs: [
          ...baseDefinition.inputs,
          {
            name: "question",
            payloadKind: "Text",
            array: false,
            required: true,
          },
        ],
        steps: [
          answerStep("answer", {
            question: { kind: "flow-input", inputName: "missing" },
            questoin: { kind: "flow-input", inputName: "question" },
          }),
          {
            kind: "action",
            stepId: "flights",
            actionDefinitionId: "getScheduledFlights",
            description: "",
            inputs: {},
          },
          {
            kind: "action",
            stepId: "unknown",
            actionDefinitionId: "doTheThing",
            description: "",
            inputs: {},
          },
        ],
      }),
    ).toEqual([
      {
        severity: "error",
        code: "duplicateInputName",
        path: ["inputs", 1, "name"],
      },
      {
        severity: "error",
        code: "unknownFlowInput",
        path: ["steps", 0, "inputs", "question"],
      },
      {
        severity: "error",
        code: "unknownInput",
        path: ["steps", 0, "inputs", "questoin"],
      },
      {
        severity: "error",
        code: "missingInput",
        path: ["steps", 1, "inputs", "airportIcao"],
      },
      {
        severity: "error",
        code: "missingInput",
        path: ["steps", 1, "inputs", "date"],
      },
      {
        severity: "error",
        code: "unknownAction",
        path: ["steps", 2, "actionDefinitionId"],
      },
      {
        severity: "warning",
        code: "unusedFlowInput",
        path: ["inputs", 0],
      },
      {
        severity: "warning",
        code: "unusedFlowInput",
        path: ["inputs", 1],
      },
    ]);
  });

  it("reports incompatible connections with the rule's reason", () => {
    const result = validateFlowDefinition({
      ...baseDefinition,
      steps: [
        answerStep("answer"),
        answerStep("again", {
          question: {
            kind: "step-output",
            stepId: "answer",
            outputName: "answer",
          },
        }),
      ],
    });

    expect(result.diagnostics).toEqual([
      {
        severity: "error",
        code: "incompatibleConnection",
        message: "A FormattedText value cannot feed an input that accepts Text",
        path: ["steps", 1, "inputs", "question"],
      },
    ]);
  });

  it("rejects a constant that isn't a valid value of its kind, with the path to the problem", () => {
    const { diagnostics } = validateFlowDefinition({
      ...baseDefinition,
      steps: [
        {
          kind: "action",
          stepId: "first",
          actionDefinitionId: "takeFirst",
          description: "",
          inputs: {
            items: {
              kind: "constant",
              payload: {
                kind: "Duration",
                value: [
                  { amount: 1, unit: "days" },
                  { amount: 1, unit: "years" },
                ],
              },
            },
            count: { kind: "constant", payload: { kind: "Number", value: 1 } },
          },
        },
      ],
    });

    expect(diagnostics.filter(({ severity }) => severity === "error")).toEqual([
      {
        severity: "error",
        code: "invalidConstant",
        message: expect.stringMatching(
          /^A Duration constant is invalid at \[1\]\.unit: /,
        ) as string,
        path: ["steps", 0, "inputs", "items", "payload", "value"],
      },
    ]);
  });

  it("accepts steps in any order", () => {
    expect(
      diagnosticsOf({
        ...baseDefinition,
        steps: [
          answerStep("summarize", {
            question: { kind: "flow-input", inputName: "question" },
            context: {
              kind: "step-output",
              stepId: "answer",
              outputName: "explanation",
            },
          }),
          answerStep("answer"),
        ],
      }),
    ).toEqual([]);
  });

  it("reports cycles", () => {
    expect(
      diagnosticsOf({
        ...baseDefinition,
        steps: [
          answerStep("a", {
            question: { kind: "flow-input", inputName: "question" },
            context: {
              kind: "step-output",
              stepId: "b",
              outputName: "explanation",
            },
          }),
          answerStep("b", {
            question: { kind: "flow-input", inputName: "question" },
            context: {
              kind: "step-output",
              stepId: "a",
              outputName: "explanation",
            },
          }),
        ],
      }),
    ).toEqual([{ severity: "error", code: "cycle", path: ["steps", 0] }]);

    expect(
      diagnosticsOf({
        ...baseDefinition,
        steps: [
          { ...answerStep("a"), runAfter: [{ stepId: "b" }] },
          { ...answerStep("b"), runAfter: [{ stepId: "a" }] },
        ],
      }),
    ).toEqual([{ severity: "error", code: "cycle", path: ["steps", 0] }]);
  });

  it("reports unnamed inputs and outputs, without rejecting the definition", () => {
    const result = validateFlowDefinition({
      ...baseDefinition,
      inputs: [
        { name: "", payloadKind: "Text", array: false, required: true },
        { name: "", payloadKind: "Text", array: false, required: true },
      ],
      steps: [
        answerStep("answer", {
          question: { kind: "flow-input", inputName: "" },
        }),
      ],
      outputs: [{ name: "", stepId: "answer", outputName: "answer" }],
    });

    expect(result.flowDefinition).not.toBeNull();
    expect(
      result.diagnostics.map(({ code, path }) => ({ code, path })),
    ).toEqual([
      { code: "unnamedInput", path: ["inputs", 0, "name"] },
      { code: "unnamedInput", path: ["inputs", 1, "name"] },
      { code: "unnamedOutput", path: ["outputs", 0, "name"] },
    ]);
  });

  it("accepts steps that run after others, and keeps their positions", () => {
    const flowDefinition = {
      ...baseDefinition,
      steps: [
        { ...answerStep("first"), position: { x: 0, y: 0 } },
        {
          ...answerStep("second"),
          position: { x: 240, y: -80.5 },
          runAfter: [{ stepId: "first" }],
        },
      ],
    };

    const result = validateFlowDefinition(flowDefinition);

    expect(result.diagnostics).toEqual([]);
    expect(result.flowDefinition).toEqual(flowDefinition);
  });

  it("reports a step run after that doesn't exist, or is the step itself", () => {
    expect(
      diagnosticsOf({
        ...baseDefinition,
        steps: [
          {
            ...answerStep("answer"),
            runAfter: [{ stepId: "missing" }, { stepId: "answer" }],
          },
        ],
      }),
    ).toEqual([
      {
        severity: "error",
        code: "unknownStep",
        path: ["steps", 0, "runAfter", 0, "stepId"],
      },
      {
        severity: "error",
        code: "selfReference",
        path: ["steps", 0, "runAfter", 1, "stepId"],
      },
    ]);
  });

  describe("values with a fallback", () => {
    const withInputs = {
      ...baseDefinition,
      inputs: [
        ...baseDefinition.inputs,
        { name: "backup", payloadKind: "Text", array: false, required: false },
        { name: "count", payloadKind: "Number", array: false, required: true },
      ],
    } satisfies FlowDefinition;

    /* Each definition leaves some of the flow's inputs unused, which is only a warning. */
    const errorsOf = (flowDefinition: unknown) =>
      diagnosticsOf(flowDefinition).filter(
        ({ severity }) => severity === "error",
      );

    const sourceCode = (stepId: string) => ({
      kind: "step-output",
      stepId,
      outputName: "sourceCode",
    });

    /* `fetch` takes its URL, or `context` for `answer`, from a's source code or else from `fallback`. */
    const definitionWith = (
      fallback: unknown,
      {
        inputName = "url",
        primary = sourceCode("a"),
      }: { inputName?: string; primary?: unknown } = {},
    ) => ({
      ...withInputs,
      steps: [
        answerStep("a"),
        answerStep("b"),
        inputName === "url"
          ? {
              kind: "action",
              stepId: "fetch",
              actionDefinitionId: "getFileFromUrl",
              description: "",
              inputs: { url: { kind: "fallback", primary, fallback } },
            }
          : answerStep("answer", {
              question: { kind: "flow-input", inputName: "question" },
              context: { kind: "fallback", primary, fallback },
            }),
      ],
    });

    it("accepts a fallback from another step or a flow input, either of which may be missing too", () => {
      expect(errorsOf(definitionWith(sourceCode("b")))).toEqual([]);
      expect(
        errorsOf(definitionWith({ kind: "flow-input", inputName: "backup" })),
      ).toEqual([]);
    });

    it("rejects a fallback of another kind, a fixed one, or one that can't be read here", () => {
      const fetchPath = ["steps", 2, "inputs", "url"];

      expect(
        errorsOf(definitionWith({ kind: "flow-input", inputName: "count" })),
      ).toEqual([
        {
          severity: "error",
          code: "kindMismatch",
          path: [...fetchPath, "fallback"],
        },
      ]);
      expect(
        errorsOf(
          definitionWith({
            kind: "constant",
            payload: { kind: "Text", value: "hash.ai" },
          }),
        ).map(({ code }) => code),
      ).toEqual(["schema"]);
      expect(errorsOf(definitionWith(sourceCode("later")))).toEqual([
        {
          severity: "error",
          code: "unknownStep",
          path: [...fetchPath, "fallback"],
        },
      ]);
    });

    it("rejects a fallback on an optional input, or for a value that's always there", () => {
      expect(
        errorsOf(definitionWith(sourceCode("b"), { inputName: "context" })),
      ).toEqual([
        {
          severity: "error",
          code: "invalidFallback",
          path: ["steps", 2, "inputs", "context"],
        },
      ]);
      expect(
        errorsOf(
          definitionWith(sourceCode("b"), {
            primary: { kind: "flow-input", inputName: "question" },
          }),
        ),
      ).toEqual([
        {
          severity: "error",
          code: "invalidFallback",
          path: ["steps", 2, "inputs", "url", "fallback"],
        },
      ]);
    });

    it("accepts a fallback for a value that's always given only when a run can skip its step without skipping this one", () => {
      const explanation = { ...sourceCode("a"), outputName: "explanation" };
      const check = {
        kind: "action",
        stepId: "check",
        actionDefinitionId: "if",
        description: "",
        inputs: {
          value: { kind: "flow-input", inputName: "count" },
          condition: {
            kind: "constant",
            payload: {
              kind: "FilterCondition",
              value: {
                kind: "all",
                conditions: [
                  {
                    kind: "condition",
                    subject: { kind: "input", payloadKind: "Number" },
                    operator: "greaterThan",
                    value: { kind: "Number", value: 1 },
                  },
                ],
              },
            },
          },
        },
      };
      /* `a` runs after `check` by `aRunsAfter`, and `fetch`, which takes its explanation, by `fetchRunsAfter`. */
      const withLines = (aRunsAfter: unknown[], fetchRunsAfter?: unknown[]) => {
        const definition = definitionWith(sourceCode("b"), {
          primary: explanation,
        });
        const [a, b, fetch] = definition.steps;

        return {
          ...definition,
          steps: [
            check,
            { ...a, runAfter: aRunsAfter },
            b,
            { ...fetch, runAfter: fetchRunsAfter },
          ],
        };
      };
      const onYes = [{ stepId: "check", outputName: "true" }];
      const neverUsed = [
        {
          severity: "error",
          code: "invalidFallback",
          path: ["steps", 3, "inputs", "url", "fallback"],
        },
      ];

      expect(errorsOf(withLines(onYes))).toEqual([]);
      /* `a` always runs. */
      expect(errorsOf(withLines([{ stepId: "check" }]))).toEqual(neverUsed);
      /* `fetch` is only reached through `a`, so it's skipped whenever `a` is. */
      expect(errorsOf(withLines(onYes, [{ stepId: "a" }]))).toEqual(neverUsed);
      /* The paths rejoin at `fetch`: it runs after `b` when `a` was skipped. */
      expect(
        errorsOf(withLines(onYes, [{ stepId: "a" }, { stepId: "b" }])),
      ).toEqual([]);
    });
  });

  describe("for-each steps", () => {
    const forEachDefinition = (
      overrides: Partial<{
        over: unknown;
        collect: unknown;
        after: unknown[];
      }>,
    ) => ({
      ...baseDefinition,
      steps: [
        {
          kind: "action",
          stepId: "queries",
          actionDefinitionId: "generateWebQueries",
          description: "",
          inputs: { prompt: { kind: "flow-input", inputName: "question" } },
        },
        {
          kind: "for-each",
          stepId: "each",
          description: "",
          over:
            "over" in overrides
              ? overrides.over
              : {
                  kind: "step-output",
                  stepId: "queries",
                  outputName: "queries",
                },
          steps: [
            answerStep("answer", {
              question: { kind: "item" },
            }),
          ],
          collect:
            "collect" in overrides
              ? overrides.collect
              : {
                  stepId: "answer",
                  outputName: "explanation",
                  as: "explanations",
                },
        },
        ...(overrides.after ?? []),
      ],
    });

    it("accepts a valid for-each step", () => {
      expect(diagnosticsOf(forEachDefinition({}))).toEqual([]);
    });

    it("reports a collected output with no name yet", () => {
      expect(
        diagnosticsOf(
          forEachDefinition({
            collect: { stepId: "answer", outputName: "explanation", as: "" },
          }),
        ),
      ).toEqual([
        {
          severity: "error",
          code: "unnamedOutput",
          path: ["steps", 1, "collect", "as"],
        },
      ]);
    });

    describe("unfinished", () => {
      const missingOver = {
        severity: "error",
        code: "missingOver",
        path: ["steps", 1, "over"],
      };
      const missingCollect = {
        severity: "error",
        code: "missingCollect",
        path: ["steps", 1, "collect"],
      };

      it("passes the shape check with no list, nothing collected or neither, reporting each on the step", () => {
        for (const [overrides, expected] of [
          [{ over: undefined }, [missingOver]],
          [{ collect: undefined }, [missingCollect]],
          [
            { over: undefined, collect: undefined },
            [missingOver, missingCollect],
          ],
        ] as const) {
          const input = forEachDefinition(overrides);
          const validation = validateFlowDefinition(input);

          expect(diagnosticsOf(input)).toEqual(expected);
          expect(
            addStepIdsToDiagnostics(input, validation.diagnostics).map(
              ({ stepId }) => stepId,
            ),
          ).toEqual(expected.map(() => "each"));
          expect(getValidFlowDefinition(validation)).toBeNull();
        }
      });

      it("still refuses a collect missing a field or with an unknown one, or a null list", () => {
        for (const overrides of [
          { collect: { stepId: "answer", outputName: "explanation" } },
          { over: null },
          {
            collect: {
              stepId: "answer",
              outputName: "explanation",
              as: "explanations",
              each: true,
            },
          },
        ]) {
          expect(
            validateFlowDefinition(forEachDefinition(overrides)).flowDefinition,
          ).toBeNull();
        }
      });
    });

    it("only lets steps inside a for-each step run after steps inside it", () => {
      expect(
        diagnosticsOf(
          forEachDefinition({
            after: [
              {
                ...answerStep("afterAnswer"),
                runAfter: [{ stepId: "answer" }],
              },
              { ...answerStep("afterEach"), runAfter: [{ stepId: "each" }] },
            ],
          }),
        ),
      ).toEqual([
        {
          severity: "error",
          code: "stepNotInScope",
          path: ["steps", 2, "runAfter", 0, "stepId"],
        },
      ]);
    });

    it("rejects iterating over a singular value", () => {
      expect(
        diagnosticsOf(
          forEachDefinition({
            over: { kind: "flow-input", inputName: "question" },
          }),
        ),
      ).toContainEqual({
        severity: "error",
        code: "overNotArray",
        path: ["steps", 1, "over"],
      });
    });

    it("iterates over a value that may be missing only if it's skipped when the value is missing", () => {
      const overOptionalInput = (over: Record<string, unknown>) => ({
        ...forEachDefinition({ over }),
        inputs: [
          ...baseDefinition.inputs,
          {
            name: "questions",
            payloadKind: "Text",
            array: true,
            required: false,
          },
        ],
      });

      expect(
        diagnosticsOf(
          overOptionalInput({ kind: "flow-input", inputName: "questions" }),
        ),
      ).toEqual([
        {
          severity: "error",
          code: "overNotRequired",
          path: ["steps", 1, "over"],
        },
      ]);

      expect(
        diagnosticsOf(
          overOptionalInput({
            kind: "flow-input",
            inputName: "questions",
            whenMissing: "skip",
          }),
        ),
      ).toEqual([]);
    });

    it("rejects a for-each step inside another", () => {
      const queriesOutput = {
        kind: "step-output",
        stepId: "queries",
        outputName: "queries",
      };

      expect(
        diagnosticsOf({
          ...baseDefinition,
          steps: [
            forEachDefinition({}).steps[0],
            {
              kind: "for-each",
              stepId: "outer",
              description: "",
              over: queriesOutput,
              steps: [
                {
                  kind: "for-each",
                  stepId: "inner",
                  description: "",
                  over: queriesOutput,
                  steps: [answerStep("answer", { question: { kind: "item" } })],
                  collect: {
                    stepId: "answer",
                    outputName: "explanation",
                    as: "explanations",
                  },
                },
              ],
              collect: {
                stepId: "inner",
                outputName: "explanations",
                as: "explanations",
              },
            },
          ],
        }),
      ).toEqual([
        {
          severity: "error",
          code: "nestedForEach",
          path: ["steps", 1, "steps", 0],
        },
      ]);
    });

    it("rejects using a nested step's output outside the for-each step", () => {
      expect(
        diagnosticsOf(
          forEachDefinition({
            after: [
              answerStep("leak", {
                question: {
                  kind: "step-output",
                  stepId: "answer",
                  outputName: "explanation",
                },
              }),
            ],
          }),
        ),
      ).toEqual([
        {
          severity: "error",
          code: "stepNotInScope",
          path: ["steps", 2, "inputs", "question"],
        },
      ]);
    });

    it("rejects consuming a value from outside a for-each step inside it", () => {
      const consumingInside = (context: unknown) =>
        diagnosticsOf({
          ...baseDefinition,
          steps: [
            {
              kind: "action",
              stepId: "queries",
              actionDefinitionId: "generateWebQueries",
              description: "",
              inputs: { prompt: { kind: "flow-input", inputName: "question" } },
            },
            {
              kind: "for-each",
              stepId: "each",
              description: "",
              over: {
                kind: "step-output",
                stepId: "queries",
                outputName: "queries",
              },
              steps: [
                answerStep("answer", {
                  question: { kind: "item", access: "consume" },
                  context,
                }),
              ],
              collect: {
                stepId: "answer",
                outputName: "explanation",
                as: "explanations",
              },
            },
          ],
        });

      expect(
        consumingInside({
          kind: "flow-input",
          inputName: "question",
          access: "consume",
        }),
      ).toEqual([
        {
          severity: "error",
          code: "consumedIntoForEach",
          path: ["steps", 1, "steps", 0, "inputs", "context"],
        },
      ]);
      expect(
        consumingInside({
          kind: "step-output",
          stepId: "queries",
          outputName: "queries",
          access: "consume",
        }).map(({ code }) => code),
      ).toContain("consumedIntoForEach");
      expect(
        consumingInside({ kind: "flow-input", inputName: "question" }),
      ).toEqual([]);
    });

    it("rejects an item outside a for-each step", () => {
      expect(
        diagnosticsOf({
          ...baseDefinition,
          steps: [
            answerStep("answer", {
              question: { kind: "item" },
            }),
          ],
        }),
      ).toContainEqual({
        severity: "error",
        code: "itemOutsideForEach",
        path: ["steps", 0, "inputs", "question"],
      });
    });

    it("rejects a for-each step that collects from itself or from another for-each step", () => {
      const usesCollected = answerStep("after", {
        question: { kind: "flow-input", inputName: "question" },
        context: {
          kind: "step-output",
          stepId: "each",
          outputName: "explanations",
        },
      });

      expect(
        diagnosticsOf(
          forEachDefinition({
            collect: {
              stepId: "each",
              outputName: "explanations",
              as: "explanations",
            },
            after: [usesCollected],
          }),
        ),
      ).toContainEqual({
        severity: "error",
        code: "invalidCollect",
        path: ["steps", 1, "collect", "stepId"],
      });

      const collectsFrom = (stepId: string, from: string) => ({
        kind: "for-each",
        stepId,
        description: "",
        over: { kind: "step-output", stepId: "queries", outputName: "queries" },
        steps: [],
        collect: {
          stepId: from,
          outputName: "explanations",
          as: "explanations",
        },
      });

      expect(
        diagnosticsOf({
          ...forEachDefinition({}),
          steps: [
            forEachDefinition({}).steps[0],
            collectsFrom("each", "other"),
            collectsFrom("other", "each"),
            usesCollected,
          ],
        }),
      ).toContainEqual({
        severity: "error",
        code: "invalidCollect",
        path: ["steps", 1, "collect", "stepId"],
      });
    });

    it("rejects collecting an output the step does not have", () => {
      expect(
        diagnosticsOf(
          forEachDefinition({
            collect: {
              stepId: "answer",
              outputName: "missing",
              as: "answers",
            },
          }),
        ),
      ).toContainEqual({
        severity: "error",
        code: "unknownStepOutput",
        path: ["steps", 1, "collect", "outputName"],
      });
    });
  });

  describe("conditions of filterList, find and if steps", () => {
    const scoreAbove = (score: number) => ({
      kind: "all",
      conditions: [
        {
          kind: "condition",
          subject: { kind: "field", path: ["score"], payloadKind: "Number" },
          operator: "greaterThan",
          value: { kind: "Number", value: score },
        },
      ],
    });

    const conditionStep = (
      actionDefinitionId: "filterList" | "find" | "if",
      condition: Record<string, unknown>,
      subject: Record<string, unknown> = {
        kind: "flow-input",
        inputName: actionDefinitionId === "if" ? "page" : "pages",
      },
    ) => ({
      kind: "action",
      stepId: actionDefinitionId,
      actionDefinitionId,
      description: "",
      inputs: {
        [actionDefinitionId === "if" ? "value" : "items"]: subject,
        condition,
      },
    });

    const definition = (...steps: unknown[]) => ({
      ...baseDefinition,
      inputs: [
        { name: "pages", payloadKind: "WebPage", array: true, required: true },
        { name: "page", payloadKind: "WebPage", array: false, required: true },
        {
          name: "condition",
          payloadKind: "FilterCondition",
          array: false,
          required: true,
        },
      ],
      steps,
    });

    const constantCondition = (value: unknown) => ({
      kind: "constant",
      payload: { kind: "FilterCondition", value },
    });

    it.each(["filterList", "find", "if"] as const)(
      "accepts a %s condition that fits the kind it's given",
      (actionDefinitionId) => {
        expect(
          diagnosticsOf(
            definition(
              conditionStep(
                actionDefinitionId,
                constantCondition(scoreAbove(8)),
              ),
            ),
          ).filter(({ severity }) => severity === "error"),
        ).toEqual([]);
      },
    );

    it("accepts a step on each of an if's paths", () => {
      expect(
        diagnosticsOf(
          definition(
            conditionStep("if", constantCondition(scoreAbove(8))),
            {
              ...conditionStep("filterList", constantCondition(scoreAbove(8))),
              stepId: "onYes",
              runAfter: [{ stepId: "if", outputName: "true" }],
            },
            {
              ...conditionStep("filterList", constantCondition(scoreAbove(8))),
              stepId: "onNo",
              runAfter: [{ stepId: "if", outputName: "false" }],
            },
          ),
        ).filter(({ severity }) => severity === "error"),
      ).toEqual([]);
    });

    it.each(["filterList", "find", "if"] as const)(
      "rejects a %s condition that doesn't fit the kind it's given",
      (actionDefinitionId) => {
        const { diagnostics } = validateFlowDefinition(
          definition(
            conditionStep(
              actionDefinitionId,
              constantCondition({
                kind: "all",
                conditions: [
                  {
                    kind: "condition",
                    subject: { kind: "entityType" },
                    operator: "isOfType",
                    value: {
                      kind: "VersionedUrl",
                      value:
                        "https://example.com/types/entity-type/company/v/1",
                    },
                  },
                ],
              }),
            ),
          ),
        );

        expect(diagnostics).toContainEqual({
          severity: "error",
          code: "invalidInput",
          message:
            "Entity subjects require an EntityId or proposed entity input.",
          path: ["steps", 0, "inputs", "condition"],
        });
      },
    );

    it("rejects a condition that isn't a constant", () => {
      expect(
        diagnosticsOf(
          definition(
            conditionStep("filterList", {
              kind: "flow-input",
              inputName: "condition",
            }),
          ),
        ),
      ).toContainEqual({
        severity: "error",
        code: "invalidInput",
        path: ["steps", 0, "inputs", "condition"],
      });
    });

    it("leaves the condition to the step when the kind it's given doesn't resolve", () => {
      const unresolved = conditionStep(
        "filterList",
        constantCondition(scoreAbove(8)),
        { kind: "step-output", stepId: "first", outputName: "matching" },
      );

      expect(
        diagnosticsOf(
          definition(
            {
              ...conditionStep("filterList", constantCondition(scoreAbove(8))),
              stepId: "first",
              inputs: { condition: constantCondition(scoreAbove(8)) },
            },
            { ...unresolved, stepId: "second" },
          ),
        ).filter(({ code }) => code === "invalidInput"),
      ).toEqual([]);
    });
  });

  describe("sort keys of orderBy steps", () => {
    const orderByDefinition = (sortBy: Record<string, unknown>) => ({
      ...baseDefinition,
      inputs: [
        { name: "pages", payloadKind: "WebPage", array: true, required: true },
        {
          name: "sortBy",
          payloadKind: "SortKey",
          array: false,
          required: true,
        },
      ],
      steps: [
        {
          kind: "action",
          stepId: "order",
          actionDefinitionId: "orderBy",
          description: "",
          inputs: {
            items: { kind: "flow-input", inputName: "pages" },
            sortBy,
          },
        },
      ],
    });

    const constantSortKey = (subject: Record<string, unknown>) => ({
      kind: "constant",
      payload: { kind: "SortKey", value: { subject, direction: "ascending" } },
    });

    it("accepts a constant sort key that fits the items, or one from elsewhere", () => {
      for (const sortBy of [
        constantSortKey({
          kind: "field",
          path: ["title"],
          payloadKind: "Text",
        }),
        { kind: "flow-input", inputName: "sortBy" },
      ]) {
        expect(
          diagnosticsOf(orderByDefinition(sortBy)).filter(
            ({ severity }) => severity === "error",
          ),
        ).toEqual([]);
      }
    });

    it.each([
      {
        name: "of a kind that can't be sorted",
        subject: { kind: "field", path: ["url"], payloadKind: "WebPage" },
        message:
          "A sort key's subject must be of kind ActorType, Boolean, Date, DateTime, EntityId, GoogleAccountId, Number, Text, VersionedUrl.",
      },
      {
        name: "that doesn't fit the items",
        subject: {
          kind: "entityProperty",
          propertyTypeBaseUrl: "https://example.com/property-type/name/",
          payloadKind: "Text",
        },
        message:
          "Entity subjects require an EntityId or proposed entity input.",
      },
    ])("rejects a sort key $name", ({ subject, message }) => {
      expect(
        validateFlowDefinition(
          orderByDefinition(constantSortKey(subject)),
        ).diagnostics.filter(({ severity }) => severity === "error"),
      ).toEqual([
        {
          severity: "error",
          code: "invalidInput",
          message,
          path: ["steps", 0, "inputs", "sortBy"],
        },
      ]);
    });
  });

  describe("properties of createEntity steps", () => {
    const nameUrl = "https://example.com/types/property-type/name/";
    const emailUrl = "https://example.com/types/property-type/email/";
    const text = { dataTypeId: "https://example.com/types/data-type/text/v/1" };

    const errorsOf = (properties: unknown) =>
      validateFlowDefinition({
        ...baseDefinition,
        inputs: [
          {
            name: "properties",
            payloadKind: "PropertyObjectWithMetadata",
            array: false,
            required: true,
          },
        ],
        steps: [
          {
            kind: "action",
            stepId: "create",
            actionDefinitionId: "createEntity",
            description: "",
            inputs: {
              entityTypeIds: {
                kind: "constant",
                payload: {
                  kind: "VersionedUrl",
                  value: ["https://example.com/types/entity-type/person/v/1"],
                },
              },
              properties,
            },
          },
        ],
      }).diagnostics.filter(({ severity }) => severity === "error");

    const constant = (value: unknown) => ({
      kind: "constant",
      payload: { kind: "PropertyObjectWithMetadata", value },
    });

    it.each([
      {
        name: "a constant with a data type ID for each value, including in a list",
        properties: constant({
          value: {
            [nameUrl]: { value: "Ada", metadata: text },
            [emailUrl]: {
              value: [{ value: "ada@example.com", metadata: text }],
            },
          },
        }),
      },
      {
        name: "a constant with no properties",
        properties: constant({ value: {} }),
      },
      {
        name: "a flow input, which is checked when the step runs",
        properties: { kind: "flow-input", inputName: "properties" },
      },
    ])("accepts $name", ({ properties }) => {
      expect(errorsOf(properties)).toEqual([]);
    });

    it.each<{
      name: string;
      value: unknown;
      message: string;
      constantMessage?: string;
    }>([
      {
        name: "properties without metadata",
        value: { [nameUrl]: "Ada" },
        message:
          "Properties must be an object whose value is keyed by property type base URL.",
        constantMessage:
          "A PropertyObjectWithMetadata constant is invalid at value: Invalid input: expected record, received undefined",
      },
      {
        name: "a property type versioned URL rather than a base URL",
        value: {
          value: { [`${nameUrl}v/1`]: { value: "Ada", metadata: text } },
        },
        message: `"${nameUrl}v/1" is not a property type base URL.`,
      },
      {
        name: "a value without a data type ID",
        value: {
          value: {
            [nameUrl]: { value: "Ada", metadata: { dataTypeId: null } },
          },
        },
        message: `Property ${nameUrl} must give the data type ID of each of its values.`,
      },
      {
        name: "an item of a list without a data type ID",
        value: {
          value: { [emailUrl]: { value: [{ value: "ada@example.com" }] } },
        },
        message: `Property ${emailUrl} must give the data type ID of each of its values.`,
      },
    ])("rejects $name", ({ value, message, constantMessage }) => {
      expect(errorsOf(constant(value))).toEqual([
        ...(constantMessage
          ? [
              {
                severity: "error",
                code: "invalidConstant",
                message: constantMessage,
                path: ["steps", 0, "inputs", "properties", "payload", "value"],
              },
            ]
          : []),
        {
          severity: "error",
          code: "invalidInput",
          message,
          path: ["steps", 0, "inputs", "properties"],
        },
      ]);
    });
  });

  describe("link ends of createEntity steps", () => {
    const errorsOf = (linkInputs: Record<string, unknown>) =>
      validateFlowDefinition({
        ...baseDefinition,
        inputs: [
          {
            name: "company",
            payloadKind: "EntityId",
            array: false,
            required: true,
          },
          {
            name: "person",
            payloadKind: "EntityId",
            array: false,
            required: true,
          },
        ],
        steps: [
          {
            kind: "action",
            stepId: "create",
            actionDefinitionId: "createEntity",
            description: "",
            inputs: {
              entityTypeIds: {
                kind: "constant",
                payload: {
                  kind: "VersionedUrl",
                  value: [
                    "https://example.com/types/entity-type/works-for/v/1",
                  ],
                },
              },
              properties: {
                kind: "constant",
                payload: {
                  kind: "PropertyObjectWithMetadata",
                  value: { value: {} },
                },
              },
              ...linkInputs,
            },
          },
        ],
      }).diagnostics.filter(({ severity }) => severity === "error");

    const person = { kind: "flow-input", inputName: "person" };
    const company = { kind: "flow-input", inputName: "company" };

    it("accepts both ends", () => {
      expect(
        errorsOf({ leftEntityId: person, rightEntityId: company }),
      ).toEqual([]);
    });

    it.each([
      {
        name: "the entity a link links from without the one it links to",
        linkInputs: { leftEntityId: person },
        missing: "rightEntityId",
      },
      {
        name: "the entity a link links to without the one it links from",
        linkInputs: { rightEntityId: company },
        missing: "leftEntityId",
      },
    ])("rejects $name", ({ linkInputs, missing }) => {
      expect(errorsOf(linkInputs)).toEqual([
        {
          severity: "error",
          code: "invalidInput",
          message: linkEndsMessage,
          path: ["steps", 0, "inputs", missing],
        },
      ]);
    });
  });

  describe("property patches of updateEntity steps", () => {
    const nameUrl = "https://example.com/types/property-type/name/";
    const emailUrl = "https://example.com/types/property-type/email/";
    const text = { dataTypeId: "https://example.com/types/data-type/text/v/1" };

    const errorsOf = (
      propertyPatches: unknown,
      otherInputs: Record<string, unknown> = {},
    ) =>
      validateFlowDefinition({
        ...baseDefinition,
        inputs: [
          {
            name: "person",
            payloadKind: "EntityId",
            array: false,
            required: true,
          },
          {
            name: "patches",
            payloadKind: "PropertyPatch",
            array: true,
            required: true,
          },
          {
            name: "types",
            payloadKind: "VersionedUrl",
            array: true,
            required: true,
          },
        ],
        steps: [
          {
            kind: "action",
            stepId: "update",
            actionDefinitionId: "updateEntity",
            description: "",
            inputs: {
              entityId: { kind: "flow-input", inputName: "person" },
              ...(propertyPatches === undefined ? {} : { propertyPatches }),
              ...otherInputs,
            },
          },
        ],
      }).diagnostics.filter(({ severity }) => severity === "error");

    const types = { kind: "flow-input", inputName: "types" };

    const constant = (value: unknown) => ({
      kind: "constant",
      payload: { kind: "PropertyPatch", value },
    });

    it.each([
      {
        name: "constant patches that add, replace and remove whole properties",
        propertyPatches: constant([
          {
            op: "add",
            path: [nameUrl],
            property: { value: "Ada", metadata: text },
          },
          {
            op: "replace",
            path: [emailUrl],
            property: { value: [{ value: "ada@example.com", metadata: text }] },
          },
          {
            op: "remove",
            path: ["https://example.com/types/property-type/age/"],
          },
        ]),
      },
      {
        name: "a flow input, which is checked when the step runs",
        propertyPatches: { kind: "flow-input", inputName: "patches" },
      },
      {
        name: "types with no patches",
        propertyPatches: constant([]),
        otherInputs: { entityTypeIds: types },
      },
    ])("accepts $name", ({ propertyPatches, otherInputs }) => {
      expect(errorsOf(propertyPatches, otherInputs)).toEqual([]);
    });

    it("rejects types without patches, so that the step is skipped when connected patches are missing", () => {
      expect(errorsOf(undefined, { entityTypeIds: types })).toEqual([
        {
          severity: "error",
          code: "missingInput",
          message:
            'Required input "propertyPatches" of action "updateEntity" is not connected',
          path: ["steps", 0, "inputs", "propertyPatches"],
        },
      ]);
    });

    it.each<{
      name: string;
      value: unknown;
      message: string;
      constantMessage?: string;
    }>([
      {
        name: "no patches, without types",
        value: [],
        message: noEntityChangesMessage,
      },
      {
        name: "an op the graph doesn't have",
        value: [{ op: "move", path: [nameUrl] }],
        message: "Property patch 1 must have an op of add, remove, replace.",
        constantMessage:
          "A PropertyPatch constant is invalid at [0].op: Invalid discriminator value. Expected 'add' | 'replace' | 'remove'",
      },
      {
        name: "a path of a property type versioned URL",
        value: [{ op: "remove", path: [`${nameUrl}v/1`] }],
        message:
          "Property patch 1 must have a path of a property type base URL.",
      },
      {
        name: "a path inside a property's value",
        value: [
          { op: "remove", path: [nameUrl] },
          { op: "remove", path: [emailUrl, 0] },
        ],
        message: `Property patch 2 changes part of property ${emailUrl}, which isn't supported yet: give its whole value.`,
      },
      {
        name: "two patches to the same property, which fail if applied again",
        value: [
          {
            op: "replace",
            path: [nameUrl],
            property: { value: "Ada", metadata: text },
          },
          { op: "remove", path: [nameUrl] },
        ],
        message: `Property patch 2 changes property ${nameUrl} again: give one patch per property.`,
      },
      {
        name: "a value without a data type ID",
        value: [
          {
            op: "add",
            path: [nameUrl],
            property: { value: "Ada", metadata: { dataTypeId: null } },
          },
        ],
        message: `Property ${nameUrl} must give the data type ID of each of its values.`,
      },
    ])("rejects $name", ({ value, message, constantMessage }) => {
      expect(errorsOf(constant(value))).toEqual([
        ...(constantMessage
          ? [
              {
                severity: "error",
                code: "invalidConstant",
                message: constantMessage,
                path: [
                  "steps",
                  0,
                  "inputs",
                  "propertyPatches",
                  "payload",
                  "value",
                ],
              },
            ]
          : []),
        {
          severity: "error",
          code: "invalidInput",
          message,
          path: ["steps", 0, "inputs", "propertyPatches"],
        },
      ]);
    });
  });

  describe("properties and property patches built from several values", () => {
    const nameUrl = "https://example.com/types/property-type/name/";
    const bioUrl = "https://example.com/types/property-type/bio/";
    const scoreUrl = "https://example.com/types/property-type/score/";
    const textId = "https://example.com/types/data-type/text/v/1";
    const numberId = "https://example.com/types/data-type/number/v/1";

    const flowInput = (inputName: string) => ({
      kind: "flow-input",
      inputName,
    });
    const answerOutput = (outputName: string) => ({
      kind: "step-output",
      stepId: "answer",
      outputName,
    });
    const fixed = (kind: string, value: unknown) => ({
      kind: "constant",
      payload: { kind, value },
    });

    const definitionWith = (steps: unknown[]) => ({
      ...baseDefinition,
      inputs: [
        { name: "name", payloadKind: "Text", array: false, required: true },
        {
          name: "nickname",
          payloadKind: "Text",
          array: false,
          required: false,
        },
        { name: "names", payloadKind: "Text", array: true, required: true },
        { name: "page", payloadKind: "WebPage", array: false, required: true },
        {
          name: "person",
          payloadKind: "EntityId",
          array: false,
          required: true,
        },
      ],
      steps: [
        answerStep("answer", { question: flowInput("name") }),
        ...steps,
        /* Uses every flow input, so that none is reported as unused. */
        answerStep("useInputs", {
          question: flowInput("name"),
          context: flowInput("nickname"),
        }),
        {
          kind: "for-each",
          stepId: "eachName",
          description: "",
          over: flowInput("names"),
          steps: [answerStep("inner", { question: { kind: "item" } })],
          collect: { stepId: "inner", outputName: "explanation", as: "all" },
        },
        {
          kind: "action",
          stepId: "useEntity",
          actionDefinitionId: "updateEntity",
          description: "",
          inputs: {
            entityId: flowInput("person"),
            propertyPatches: fixed("PropertyPatch", [
              { op: "remove", path: [nameUrl] },
            ]),
          },
        },
        {
          kind: "action",
          stepId: "usePage",
          actionDefinitionId: "inferEntitiesFromContent",
          description: "",
          inputs: {
            content: flowInput("page"),
            entityTypeIds: fixed("VersionedUrl", [
              "https://example.com/types/entity-type/person/v/1",
            ]),
          },
        },
      ],
    });

    const createStep = (properties: unknown, extra: object = {}) => ({
      kind: "action",
      stepId: "create",
      actionDefinitionId: "createEntity",
      description: "",
      inputs: {
        entityTypeIds: fixed("VersionedUrl", [
          "https://example.com/types/entity-type/person/v/1",
        ]),
        properties,
      },
      ...extra,
    });

    const updateStep = (propertyPatches: unknown) => ({
      kind: "action",
      stepId: "update",
      actionDefinitionId: "updateEntity",
      description: "",
      inputs: { entityId: flowInput("person"), propertyPatches },
    });

    /** Properties that give each of `valuesByBaseUrl` in the order it lists them. */
    const properties = (valuesByBaseUrl: Record<string, object>) => ({
      kind: "properties",
      values: Object.entries(valuesByBaseUrl).map(
        ([propertyBaseUrl, valueSource]) => ({
          propertyBaseUrl,
          ...valueSource,
        }),
      ),
    });

    const text = (from: unknown) => ({ dataTypeId: textId, from });

    /* The step under test is the second, after the step whose outputs it takes. */
    const inputPath = (inputName: string) => ["steps", 1, "inputs", inputName];
    /* Where the tests below that give one property give its value. */
    const nameFromPath = [...inputPath("properties"), "values", 0, "from"];

    it("accepts properties that each take a flow input, a step's output or a fixed value", () => {
      expect(
        diagnosticsOf(
          definitionWith([
            createStep(
              properties({
                [nameUrl]: text(flowInput("name")),
                [bioUrl]: text(answerOutput("explanation")),
                [scoreUrl]: { dataTypeId: numberId, from: fixed("Number", 3) },
              }),
            ),
          ]),
        ),
      ).toEqual([]);
    });

    it("accepts a value that may be missing if the step is skipped when it is", () => {
      expect(
        diagnosticsOf(
          definitionWith([
            createStep(
              properties({
                [nameUrl]: text({
                  ...flowInput("nickname"),
                  whenMissing: "skip",
                }),
                [scoreUrl]: {
                  dataTypeId: numberId,
                  from: { ...answerOutput("confidence"), whenMissing: "skip" },
                },
              }),
            ),
          ]),
        ),
      ).toEqual([]);
    });

    it("accepts property patches that set a property from a step's output and remove another", () => {
      expect(
        diagnosticsOf(
          definitionWith([
            updateStep({
              kind: "property-patches",
              patches: [
                {
                  op: "add",
                  path: [bioUrl],
                  ...text(answerOutput("explanation")),
                },
                { op: "remove", path: [nameUrl] },
              ],
            }),
          ]),
        ),
      ).toEqual([]);
    });

    it("accepts a for-each step's item as a property's value", () => {
      expect(
        diagnosticsOf({
          ...baseDefinition,
          inputs: [
            { name: "names", payloadKind: "Text", array: true, required: true },
          ],
          steps: [
            {
              kind: "for-each",
              stepId: "eachName",
              description: "",
              over: flowInput("names"),
              steps: [
                createStep(properties({ [nameUrl]: text({ kind: "item" }) })),
              ],
              collect: { stepId: "create", outputName: "entityId", as: "all" },
            },
          ],
        }),
      ).toEqual([]);
    });

    it("counts the step a property's value comes from as one its step depends on", () => {
      const [answer, create, ...others] = definitionWith([
        createStep(properties({ [bioUrl]: text(answerOutput("explanation")) })),
      ]).steps;

      /* `create` takes a value from `answer`, so `answer` can't also run after `create`. */
      expect(
        diagnosticsOf({
          ...definitionWith([]),
          steps: [
            { ...(answer as object), runAfter: [{ stepId: "create" }] },
            create,
            ...others,
          ],
        }),
      ).toEqual([{ severity: "error", code: "cycle", path: ["steps", 0] }]);
    });

    it.each<{ name: string; from: unknown; code: string; path?: unknown[] }>([
      {
        name: "a flow input that doesn't exist",
        from: flowInput("gone"),
        code: "unknownFlowInput",
      },
      {
        name: "its own step's output",
        from: { kind: "step-output", stepId: "create", outputName: "entityId" },
        code: "selfReference",
      },
      {
        name: "a value that isn't one text, number, date or true or false",
        from: flowInput("page"),
        code: "incompatibleConnection",
      },
      {
        name: "an entity ID, which may be a reference to a stored list's item",
        from: flowInput("person"),
        code: "incompatibleConnection",
      },
      {
        name: "a list",
        from: flowInput("names"),
        code: "incompatibleConnection",
      },
      {
        name: "a value wrapped into a list",
        from: { ...flowInput("name"), wrap: true },
        code: "incompatibleConnection",
      },
      {
        name: "a flow input that may be missing",
        from: flowInput("nickname"),
        code: "incompatibleConnection",
      },
      {
        name: "a fixed value that isn't one of its kind",
        from: fixed("Number", "three"),
        code: "invalidConstant",
        path: [...nameFromPath, "payload", "value"],
      },
      {
        name: "a fixed value of a kind a property can't hold",
        from: fixed("FormattedText", { format: "Plain", content: "Ada" }),
        code: "incompatibleConnection",
      },
    ])("rejects a property's value from $name", ({ from, code, path }) => {
      expect(
        diagnosticsOf(
          definitionWith([createStep(properties({ [nameUrl]: text(from) }))]),
        ),
      ).toEqual([{ severity: "error", code, path: path ?? nameFromPath }]);
    });

    it("says why a value can't be a property's", () => {
      const { diagnostics } = validateFlowDefinition(
        definitionWith([
          createStep(properties({ [nameUrl]: text(flowInput("page")) })),
        ]),
      );

      expect(diagnostics.map(({ message }) => message)).toEqual([
        "A WebPage value can't be a property's value",
      ]);
    });

    it.each([
      {
        name: "a property without a data type ID",
        source: properties({
          [nameUrl]: { dataTypeId: "text", from: flowInput("name") },
        }),
        inputName: "properties",
        message: `Property ${nameUrl} must give the data type ID of each of its values.`,
      },
      {
        name: "two patches to one property",
        source: {
          kind: "property-patches",
          patches: [
            { op: "add", path: [nameUrl], ...text(flowInput("name")) },
            { op: "remove", path: [nameUrl] },
          ],
        },
        inputName: "propertyPatches",
        message: `Property patch 2 changes property ${nameUrl} again: give one patch per property.`,
      },
    ])(
      "rejects $name, as it does in a constant",
      ({ source, inputName, message }) => {
        const step =
          inputName === "properties" ? createStep(source) : updateStep(source);

        expect(
          validateFlowDefinition(definitionWith([step])).diagnostics,
        ).toEqual([
          {
            severity: "error",
            code: "invalidBuiltSource",
            message,
            path: inputPath(inputName),
          },
        ]);
      },
    );

    it("reports a problem with a property's value where it's given, whatever comes before it", () => {
      expect(
        diagnosticsOf(
          definitionWith([
            createStep(
              properties({
                [bioUrl]: text(flowInput("name")),
                [nameUrl]: text(flowInput("gone")),
              }),
            ),
          ]),
        ),
      ).toEqual([
        {
          severity: "error",
          code: "unknownFlowInput",
          path: [...inputPath("properties"), "values", 1, "from"],
        },
      ]);
    });

    it("rejects two values for one property, which the properties they build couldn't both hold", () => {
      expect(
        validateFlowDefinition(
          definitionWith([
            createStep({
              kind: "properties",
              values: [
                { propertyBaseUrl: nameUrl, ...text(flowInput("name")) },
                { propertyBaseUrl: bioUrl, ...text(fixed("Text", "Poet")) },
                { propertyBaseUrl: nameUrl, ...text(fixed("Text", "Ada")) },
              ],
            }),
          ]),
        ).diagnostics,
      ).toEqual([
        {
          severity: "error",
          code: "invalidBuiltSource",
          message: `Property ${nameUrl} is given a value more than once: give one value per property.`,
          path: inputPath("properties"),
        },
      ]);
    });

    it("rejects an updateEntity step that neither patches properties nor changes types", () => {
      expect(
        validateFlowDefinition(
          definitionWith([
            updateStep({ kind: "property-patches", patches: [] }),
          ]),
        ).diagnostics,
      ).toEqual([
        {
          severity: "error",
          code: "invalidInput",
          message: noEntityChangesMessage,
          path: inputPath("propertyPatches"),
        },
      ]);
    });

    it("only feeds an input that takes what it builds", () => {
      expect(
        diagnosticsOf(
          definitionWith([
            createStep({
              kind: "property-patches",
              patches: [
                { op: "add", path: [nameUrl], ...text(flowInput("name")) },
              ],
            }),
          ]),
        ),
      ).toEqual([
        {
          severity: "error",
          code: "incompatibleConnection",
          path: inputPath("properties"),
        },
      ]);
    });

    it("can't be the list a for-each step iterates over", () => {
      const result = validateFlowDefinition({
        ...baseDefinition,
        steps: [
          {
            kind: "for-each",
            stepId: "each",
            description: "",
            over: properties({ [nameUrl]: text(flowInput("question")) }),
            steps: [],
          },
        ],
      });

      expect(result.flowDefinition).toBeNull();
      expect(result.diagnostics.map(({ code }) => code)).toEqual(["schema"]);
    });
  });

  describe("readEntity steps", () => {
    const emailUrl = "https://example.com/types/property-type/email/";

    const property = {
      kind: "constant",
      payload: {
        kind: "EntityProperty",
        value: { kind: "entityProperty", propertyTypeBaseUrl: emailUrl },
      },
    };

    const readDefinition = (params: {
      property?: unknown;
      typeArguments?: Record<string, unknown> | null;
      /** How the value read is connected to the question of a later step, if it is. */
      question?: Record<string, unknown>;
    }) => ({
      ...baseDefinition,
      inputs: [
        {
          name: "person",
          payloadKind: "EntityId",
          array: false,
          required: true,
        },
        {
          name: "property",
          payloadKind: "EntityProperty",
          array: false,
          required: true,
        },
      ],
      steps: [
        {
          kind: "action",
          stepId: "read",
          actionDefinitionId: "readEntity",
          description: "",
          inputs: {
            entityId: { kind: "flow-input", inputName: "person" },
            property: params.property ?? property,
          },
          ...(params.typeArguments === null
            ? {}
            : { typeArguments: params.typeArguments ?? { T: "Text" } }),
        },
        ...(params.question
          ? [
              answerStep("answer", {
                question: {
                  kind: "step-output",
                  stepId: "read",
                  outputName: "value",
                  ...params.question,
                },
              }),
            ]
          : []),
      ],
    });

    const errorsOf = (params: Parameters<typeof readDefinition>[0]) =>
      validateFlowDefinition(readDefinition(params)).diagnostics.filter(
        ({ severity }) => severity === "error",
      );

    it.each([
      { name: "a constant", property },
      {
        name: "a flow input",
        property: { kind: "flow-input", inputName: "property" },
      },
    ])(
      "gives the value the kind T, which a later step skipped when it's missing can take, for a property from $name",
      ({ property: source }) => {
        expect(
          errorsOf({ property: source, question: { whenMissing: "skip" } }),
        ).toEqual([]);
      },
    );

    it.each([
      {
        name: "a value that may be missing, unless the step is skipped",
        params: { question: {} },
        message: "may be missing",
      },
      {
        name: "a value of a kind the later step doesn't accept",
        params: {
          typeArguments: { T: "Number" },
          question: { whenMissing: "skip" },
        },
        message: "Number",
      },
    ])("rejects passing on $name", ({ params, message }) => {
      expect(errorsOf(params)).toEqual([
        expect.objectContaining({
          code: "incompatibleConnection",
          message: expect.stringContaining(message),
          path: ["steps", 1, "inputs", "question"],
        }),
      ]);
    });

    it.each<{
      name: string;
      typeArguments: Record<string, unknown> | null;
      parameter: string;
      message: string;
    }>([
      {
        name: "omitted typeArguments",
        typeArguments: null,
        parameter: "T",
        message:
          'Action "readEntity" needs type argument "T", one of Text, Number, Boolean, Date',
      },
      {
        name: "the kind DateTime for T, which the value can't have",
        typeArguments: { T: "DateTime" },
        parameter: "T",
        message:
          'Action "readEntity" needs type argument "T", one of Text, Number, Boolean, Date, but is given DateTime',
      },
      {
        name: "a kind for a type parameter the action doesn't have",
        typeArguments: { T: "Text", U: "Text" },
        parameter: "U",
        message: 'Action "readEntity" has no type parameter "U"',
      },
      {
        name: "a prototype property name as a type parameter",
        typeArguments: { T: "Text", toString: "Text" },
        parameter: "toString",
        message: 'Action "readEntity" has no type parameter "toString"',
      },
    ])("rejects $name", ({ typeArguments, parameter, message }) => {
      expect(errorsOf({ typeArguments })).toEqual([
        {
          severity: "error",
          code: "invalidTypeArgument",
          message,
          path: ["steps", 0, "typeArguments", parameter],
        },
      ]);
    });
  });

  describe("aggregations of aggregate steps", () => {
    const aggregateDefinition = (aggregation: Record<string, unknown>) => ({
      ...baseDefinition,
      inputs: [
        { name: "pages", payloadKind: "WebPage", array: true, required: true },
        {
          name: "aggregation",
          payloadKind: "Aggregation",
          array: false,
          required: true,
        },
      ],
      steps: [
        {
          kind: "action",
          stepId: "aggregate",
          actionDefinitionId: "aggregate",
          description: "",
          inputs: {
            items: { kind: "flow-input", inputName: "pages" },
            aggregation,
          },
        },
      ],
    });

    const constantAggregation = (value: Record<string, unknown>) => ({
      kind: "constant",
      payload: { kind: "Aggregation", value },
    });

    it("accepts a constant aggregation that fits the items, or one from elsewhere", () => {
      for (const aggregation of [
        constantAggregation({ operation: "count" }),
        constantAggregation({
          operation: "sum",
          subject: {
            kind: "field",
            path: ["wordCount"],
            payloadKind: "Number",
          },
        }),
        { kind: "flow-input", inputName: "aggregation" },
      ]) {
        expect(
          diagnosticsOf(aggregateDefinition(aggregation)).filter(
            ({ severity }) => severity === "error",
          ),
        ).toEqual([]);
      }
    });

    it.each([
      {
        name: "a count with a subject",
        aggregation: {
          operation: "count",
          subject: {
            kind: "field",
            path: ["wordCount"],
            payloadKind: "Number",
          },
        },
        message: "A count aggregation takes no subject.",
      },
      {
        name: "a sum of a Text subject",
        aggregation: {
          operation: "sum",
          subject: { kind: "field", path: ["title"], payloadKind: "Text" },
        },
        message: "An aggregation's subject must be of kind Number.",
      },
      {
        name: "a subject that doesn't fit the items",
        aggregation: {
          operation: "max",
          subject: {
            kind: "entityProperty",
            propertyTypeBaseUrl: "https://example.com/property-type/score/",
            payloadKind: "Number",
          },
        },
        message:
          "Entity subjects require an EntityId or proposed entity input.",
      },
    ])("rejects $name", ({ aggregation, message }) => {
      expect(
        validateFlowDefinition(
          aggregateDefinition(constantAggregation(aggregation)),
        ).diagnostics.filter(({ severity }) => severity === "error"),
      ).toEqual([
        {
          severity: "error",
          code: "invalidInput",
          message,
          path: ["steps", 0, "inputs", "aggregation"],
        },
      ]);
    });
  });

  describe("subjects and categories of classify steps", () => {
    const text = { kind: "flow-input", inputName: "question" };
    const entities = { kind: "flow-input", inputName: "people" };

    const constantCategories = (
      categories: { name: string; description?: string }[],
    ) => ({
      kind: "constant",
      payload: { kind: "Category", value: categories },
    });

    const twoCategories = constantCategories([
      { name: "Person", description: "Someone's own address" },
      { name: "Organisation" },
    ]);

    const errorsOf = (inputs: Record<string, unknown>) =>
      validateFlowDefinition({
        ...baseDefinition,
        inputs: [
          ...baseDefinition.inputs,
          {
            name: "people",
            payloadKind: "EntityId",
            array: true,
            required: true,
          },
          {
            name: "categories",
            payloadKind: "Category",
            array: true,
            required: true,
          },
        ],
        steps: [
          {
            kind: "action",
            stepId: "classify",
            actionDefinitionId: "classify",
            description: "",
            inputs,
          },
        ],
      }).diagnostics.filter(({ severity }) => severity === "error");

    it("accepts text or entities, with constant categories or ones from elsewhere", () => {
      for (const inputs of [
        { text, categories: twoCategories },
        {
          entities,
          entityProperties: {
            kind: "constant",
            payload: { kind: "Text", value: "*" },
          },
          categories: { kind: "flow-input", inputName: "categories" },
        },
      ]) {
        expect(errorsOf(inputs)).toEqual([]);
      }
    });

    it.each([
      { kind: "flow-input", inputName: "question" },
      { kind: "step-output", stepId: "source", outputName: "text" },
    ])("rejects a connected property selector: $kind", (entityProperties) => {
      expect(
        errorsOf({ entities, entityProperties, categories: twoCategories }),
      ).toContainEqual(
        expect.objectContaining({
          code: "invalidInput",
          path: ["steps", 0, "inputs", "entityProperties"],
          message: expect.stringContaining("saved constant"),
        }),
      );
    });

    it.each([0, 20, 21])(
      "checks the constant entity count %i when saving",
      (count) => {
        const errors = errorsOf({
          entities: {
            kind: "constant",
            payload: {
              kind: "EntityId",
              value: Array.from(
                { length: count },
                (_, index) =>
                  `00000000-0000-4000-8000-000000000001~00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
              ),
            },
          },
          entityProperties: {
            kind: "constant",
            payload: { kind: "Text", value: "*" },
          },
          categories: twoCategories,
        });
        expect(errors).toEqual(
          count === 20
            ? []
            : [
                expect.objectContaining({
                  path: ["steps", 0, "inputs", "entities"],
                }),
              ],
        );
      },
    );

    it("bounds raw category names before trimming and keeps diagnostics short", () => {
      expect(
        errorsOf({
          text,
          categories: constantCategories([
            { name: "a".repeat(200) },
            { name: "Other" },
          ]),
        }),
      ).toEqual([]);
      const errors = errorsOf({
        text,
        categories: constantCategories([
          { name: `A${" ".repeat(200)}` },
          { name: "a" },
        ]),
      });
      expect(errors).toEqual([
        expect.objectContaining({
          message: "Give each category a name of at most 200 characters.",
        }),
      ]);
    });

    it.each([
      {
        name: "both text and entities",
        subject: { text, entities },
        input: "entities",
        code: "invalidInput",
        message: "Give either text or entities to classify, not both.",
      },
      {
        name: "neither text nor entities, as a missing input",
        subject: {},
        input: "text",
        code: "missingInput",
        message: "Give text or entities to classify.",
      },
      {
        name: "whitespace-only constant text",
        subject: {
          text: { kind: "constant", payload: { kind: "Text", value: " \n" } },
        },
        input: "text",
        code: "invalidInput",
        message: "The text to classify is empty.",
      },
      {
        name: "more property URLs than the limit, even repeated valid ones",
        subject: {
          entities,
          entityProperties: {
            kind: "constant",
            payload: {
              kind: "Text",
              value: Array(101)
                .fill("https://example.com/@example/types/property-type/email/")
                .join(" "),
            },
          },
        },
        input: "entityProperties",
        code: "invalidInput",
        message: "Give at most 100 property type URLs.",
      },
      {
        name: "a property selection longer than the limit, before parsing it",
        subject: {
          entities,
          entityProperties: {
            kind: "constant",
            payload: { kind: "Text", value: `*${" ".repeat(20_000)}` },
          },
        },
        input: "entityProperties",
        code: "invalidInput",
        message: "Give at most 20000 characters of property type URLs.",
      },
    ])("rejects $name", ({ subject, input, code, message }) => {
      expect(errorsOf({ ...subject, categories: twoCategories })).toEqual([
        {
          severity: "error",
          code,
          message,
          path: ["steps", 0, "inputs", input],
        },
      ]);
    });

    it.each([
      {
        name: "one category",
        categories: [{ name: "Person" }],
        message: "Give from 2 to 20 categories, not 1.",
      },
      {
        name: "21 categories",
        categories: Array.from({ length: 21 }, (_, index) => ({
          name: `Category ${index}`,
        })),
        message: "Give from 2 to 20 categories, not 21.",
      },
      {
        name: "a category named only with spaces",
        categories: [{ name: "Person" }, { name: "  ", description: "Other" }],
        message: "Give every category a name.",
      },
      {
        name: "names that differ only in case and spaces",
        categories: [
          { name: "Person" },
          { name: "Organisation" },
          { name: " organisation" },
        ],
        message:
          "Give each category a different name: categories 2 and 3 are the same.",
      },
    ])("rejects $name", ({ categories, message }) => {
      expect(
        errorsOf({ text, categories: constantCategories(categories) }),
      ).toEqual([
        {
          severity: "error",
          code: "invalidInput",
          message,
          path: ["steps", 0, "inputs", "categories"],
        },
      ]);
    });

    it.each([
      { name: "with a name that isn't text", category: { name: 3 } },
      { name: "that isn't an object", category: null },
    ])("reports a category $name, rather than throwing", ({ category }) => {
      expect(
        errorsOf({
          text,
          categories: constantCategories([
            { name: "Person" },
            category as unknown as { name: string },
          ]),
        }).map(({ code }) => code),
      ).toEqual(expect.arrayContaining(["invalidConstant"]));
    });

    it("accepts 20 categories", () => {
      expect(
        errorsOf({
          text,
          categories: constantCategories(
            Array.from({ length: 20 }, (_, index) => ({
              name: `Category ${index}`,
            })),
          ),
        }),
      ).toEqual([]);
    });
  });

  describe("addresses of sendEmail steps", () => {
    const sendEmailDefinition = (inputs: { to: string; replyTo?: string }) => ({
      ...baseDefinition,
      inputs: [],
      steps: [
        {
          kind: "action",
          stepId: "send",
          actionDefinitionId: "sendEmail",
          description: "",
          inputs: Object.fromEntries(
            Object.entries({
              subject: "Hello",
              body: "Hi Ada",
              ...inputs,
            }).map(([inputName, value]) => [
              inputName,
              { kind: "constant", payload: { kind: "Text", value } },
            ]),
          ),
        },
      ],
    });

    it.each([
      { to: " ada@hash.ai " },
      { to: "ada@hash.ai", replyTo: "grace@example.com" },
      /* A Reply-to left blank is one that isn't given. */
      { to: "ada@hash.ai", replyTo: "  " },
    ])("accepts $to with a Reply-to of $replyTo", (inputs) => {
      expect(diagnosticsOf(sendEmailDefinition(inputs))).toEqual([]);
    });

    it("rejects a typed recipient or Reply-to that isn't one address, on its input", () => {
      expect(
        diagnosticsOf(
          sendEmailDefinition({
            to: "ada@hash.ai, grace@example.com",
            replyTo: "ada",
          }),
        ),
      ).toEqual([
        {
          severity: "error",
          code: "invalidInput",
          path: ["steps", 0, "inputs", "to"],
        },
        {
          severity: "error",
          code: "invalidInput",
          path: ["steps", 0, "inputs", "replyTo"],
        },
      ]);
    });
  });

  describe("counts of takeFirst steps", () => {
    const takeFirstDefinition = (count: number) => ({
      ...baseDefinition,
      inputs: [
        { name: "pages", payloadKind: "WebPage", array: true, required: true },
      ],
      steps: [
        {
          kind: "action",
          stepId: "take",
          actionDefinitionId: "takeFirst",
          description: "",
          inputs: {
            items: { kind: "flow-input", inputName: "pages" },
            count: {
              kind: "constant",
              payload: { kind: "Number", value: count },
            },
          },
        },
      ],
    });

    it.each([0, 10])("accepts a count of %s", (count) => {
      expect(diagnosticsOf(takeFirstDefinition(count))).toEqual([]);
    });

    it.each([-1, 2.5])(
      "rejects a count of %s, which isn't a whole number of 0 or more",
      (count) => {
        expect(
          validateFlowDefinition(takeFirstDefinition(count)).diagnostics,
        ).toEqual([
          {
            severity: "error",
            code: "invalidInput",
            message: "The count must be a whole number, 0 or more.",
            path: ["steps", 0, "inputs", "count"],
          },
        ]);
      },
    );
  });

  describe("transforms of transformText steps", () => {
    /* Enrich company looks up the domain the step gets from the email. */
    const transformTextDefinition = (transform: unknown) => ({
      ...baseDefinition,
      inputs: [
        { name: "email", payloadKind: "Text", array: false, required: true },
      ],
      steps: [
        {
          kind: "action",
          stepId: "domain",
          actionDefinitionId: "transformText",
          description: "",
          inputs: {
            text: { kind: "flow-input", inputName: "email" },
            transform: {
              kind: "constant",
              payload: { kind: "TextTransform", value: transform },
            },
          },
        },
        {
          kind: "action",
          stepId: "company",
          actionDefinitionId: "enrichCompany",
          description: "",
          inputs: {
            company: {
              kind: "step-output",
              stepId: "domain",
              outputName: "result",
              whenMissing: "skip",
            },
          },
        },
      ],
    });

    it.each([
      { operation: "extractEmailDomain" },
      { operation: "split", separator: " ", part: "first" },
    ])("accepts %j, and its result as a company's domain", (transform) => {
      expect(diagnosticsOf(transformTextDefinition(transform))).toEqual([]);
    });

    it("reports a split without a separator as missing it", () => {
      expect(
        validateFlowDefinition(
          transformTextDefinition({
            operation: "split",
            separator: "",
            part: "last",
          }),
        ).diagnostics,
      ).toEqual([
        {
          severity: "error",
          code: "missingInput",
          message: "A split needs a separator.",
          path: [
            "steps",
            0,
            "inputs",
            "transform",
            "payload",
            "value",
            "separator",
          ],
        },
      ]);
    });

    it("reports a transform that isn't an object as an invalid constant", () => {
      expect(
        diagnosticsOf(transformTextDefinition(null)).map(({ code }) => code),
      ).toContain("invalidConstant");
    });
  });

  describe("identifiers of enrichPerson steps", () => {
    const text = (value: string) => ({
      kind: "constant",
      payload: { kind: "Text", value },
    });

    const fromFlowInput = { kind: "flow-input", inputName: "email" };

    const enrichPersonDefinition = (inputs: Record<string, unknown>) => ({
      ...baseDefinition,
      /* Only a flow that connects the email declares it, as validation warns of an unused flow input. */
      inputs:
        inputs.email === fromFlowInput
          ? [
              {
                name: "email",
                payloadKind: "Text",
                array: false,
                required: false,
              },
            ]
          : [],
      steps: [
        {
          kind: "action",
          stepId: "enrich",
          actionDefinitionId: "enrichPerson",
          description: "",
          inputs,
        },
      ],
    });

    it.each([
      ["an email from the flow's input", { email: fromFlowInput }],
      [
        "a LinkedIn URL alone",
        { linkedInUrl: text("https://www.linkedin.com/in/someone") },
      ],
      [
        "an empty email beside a LinkedIn URL",
        {
          email: text(""),
          linkedInUrl: text("https://www.linkedin.com/in/someone"),
        },
      ],
    ])("accepts %s", (_, inputs) => {
      expect(diagnosticsOf(enrichPersonDefinition(inputs))).toEqual([]);
    });

    it.each([
      ["neither", {}, "email"],
      [
        "only empty text",
        { email: text("  "), linkedInUrl: text("") },
        "email",
      ],
      [
        "an empty LinkedIn URL alone",
        { linkedInUrl: text(" ") },
        "linkedInUrl",
      ],
    ])("rejects a step given %s", (_, inputs, inputName) => {
      expect(
        validateFlowDefinition(enrichPersonDefinition(inputs)).diagnostics,
      ).toEqual([
        {
          severity: "error",
          code: "invalidInput",
          message: noPersonIdentifierMessage,
          path: ["steps", 0, "inputs", inputName],
        },
      ]);
    });
  });

  describe("attributes of updatePerson steps", () => {
    const enrichStep = {
      kind: "action",
      stepId: "enrich",
      actionDefinitionId: "enrichPerson",
      description: "",
      inputs: { email: { kind: "flow-input", inputName: "question" } },
    };

    const updatePersonDefinition = (inputs: Record<string, unknown>) => ({
      ...baseDefinition,
      steps: [
        enrichStep,
        {
          kind: "action",
          stepId: "update",
          actionDefinitionId: "updatePerson",
          description: "",
          inputs: {
            person: { kind: "flow-input", inputName: "question" },
            ...inputs,
          },
        },
      ],
    });

    const attributes = (values: { attribute: string; from: unknown }[]) => ({
      attributes: { kind: "person-attributes", values },
    });

    const fromEnrich = (outputName: string) => ({
      kind: "step-output",
      stepId: "enrich",
      outputName,
    });

    const stamp = (name: string) => ({
      stamp: { kind: "constant", payload: { kind: "Text", value: name } },
    });

    it("takes values that may be missing, of text, numbers and booleans, without skipping the step", () => {
      expect(
        diagnosticsOf(
          updatePersonDefinition({
            ...attributes([
              { attribute: "title", from: fromEnrich("title") },
              { attribute: "found", from: fromEnrich("found") },
              {
                attribute: "employees",
                from: {
                  kind: "constant",
                  payload: { kind: "Number", value: 0 },
                },
              },
            ]),
            ...stamp("enriched_at"),
          }),
        ),
      ).toEqual([]);
    });

    it("saves the stamp alone", () => {
      expect(
        diagnosticsOf(updatePersonDefinition(stamp("processed_at"))),
      ).toEqual([]);
    });

    it("reports a step with nothing to save", () => {
      expect(
        validateFlowDefinition(updatePersonDefinition(attributes([])))
          .diagnostics,
      ).toEqual([
        {
          severity: "error",
          code: "invalidInput",
          message:
            "Add an attribute to save, or a field to stamp with the time.",
          path: ["steps", 1, "inputs", "attributes"],
        },
      ]);
    });

    it("rejects a value that isn't text, a number or a boolean", () => {
      expect(
        diagnosticsOf(
          updatePersonDefinition(
            attributes([
              {
                attribute: "seen_on",
                from: {
                  kind: "constant",
                  payload: { kind: "Date", value: "2026-12-15" },
                },
              },
            ]),
          ),
        ),
      ).toEqual([
        {
          severity: "error",
          code: "incompatibleConnection",
          path: ["steps", 1, "inputs", "attributes", "values", 0, "from"],
        },
      ]);
    });

    it.each([
      "email",
      "ID",
      "Phone",
      "anonymous_id",
      "created_at",
      "unsubscribed",
      "cio_id",
      "_update",
    ])("rejects the reserved attribute %s", (name) => {
      expect(
        diagnosticsOf(
          updatePersonDefinition(
            attributes([{ attribute: name, from: fromEnrich("title") }]),
          ),
        ),
      ).toEqual([
        {
          severity: "error",
          code: "invalidBuiltSource",
          path: ["steps", 1, "inputs", "attributes"],
        },
      ]);
    });

    it("names all oversized fixed attributes", () => {
      expect(
        validateBuiltSource({
          kind: "person-attributes",
          values: ["bio", "notes"].map((attribute) => ({
            attribute,
            from: {
              kind: "constant",
              payload: { kind: "Text", value: "é".repeat(501) },
            },
          })),
        }),
      ).toBe('"bio", "notes" are longer than Customer.io\'s 1,000 bytes.');
    });

    it("rejects a fixed value longer than 1,000 bytes", () => {
      expect(
        diagnosticsOf(
          updatePersonDefinition(
            attributes([
              { attribute: "title", from: fromEnrich("title") },
              {
                attribute: "bio",
                from: {
                  kind: "constant",
                  /* 501 characters, but 1,002 bytes. */
                  payload: { kind: "Text", value: "é".repeat(501) },
                },
              },
            ]),
          ),
        ),
      ).toEqual([
        {
          severity: "error",
          code: "invalidBuiltSource",
          path: ["steps", 1, "inputs", "attributes"],
        },
      ]);
    });

    it("rejects an attribute given twice", () => {
      expect(
        diagnosticsOf(
          updatePersonDefinition(
            attributes([
              { attribute: "title", from: fromEnrich("title") },
              { attribute: "title", from: fromEnrich("headline") },
            ]),
          ),
        ),
      ).toEqual([
        {
          severity: "error",
          code: "invalidBuiltSource",
          path: ["steps", 1, "inputs", "attributes"],
        },
      ]);
    });

    it.each([
      ["a reserved field", "cio_enriched_at"],
      ["a field an attribute also saves", "title"],
    ])("rejects a stamp on %s", (_, name) => {
      expect(
        diagnosticsOf(
          updatePersonDefinition({
            ...attributes([{ attribute: "title", from: fromEnrich("title") }]),
            ...stamp(name),
          }),
        ),
      ).toEqual([
        {
          severity: "error",
          code: "invalidInput",
          path: ["steps", 1, "inputs", "stamp"],
        },
      ]);
    });
  });

  describe("limits of findPeople steps", () => {
    const findPeopleDefinition = (limit?: number) => ({
      ...baseDefinition,
      inputs: [],
      steps: [
        {
          kind: "action",
          stepId: "find",
          actionDefinitionId: "findPeople",
          description: "",
          inputs: {
            filter: {
              kind: "constant",
              payload: {
                kind: "PersonFilter",
                value: {
                  match: "all",
                  conditions: [
                    {
                      kind: "segment",
                      segmentId: 4,
                      operator: "inSegment",
                    },
                  ],
                },
              },
            },
            ...(limit === undefined
              ? {}
              : {
                  limit: {
                    kind: "constant",
                    payload: { kind: "Number", value: limit },
                  },
                }),
          },
        },
      ],
    });

    it.each([undefined, 1, 1000])("accepts a limit of %s", (limit) => {
      expect(diagnosticsOf(findPeopleDefinition(limit))).toEqual([]);
    });

    it.each([0, 1001, 2.5])("rejects a limit of %s", (limit) => {
      expect(
        validateFlowDefinition(findPeopleDefinition(limit)).diagnostics,
      ).toEqual([
        {
          severity: "error",
          code: "invalidInput",
          message: "The limit must be a whole number from 1 to 1,000.",
          path: ["steps", 0, "inputs", "limit"],
        },
      ]);
    });
  });

  describe("queries of queryEntities steps", () => {
    const queryEntitiesDefinition = (query?: EntityQuery) => ({
      ...baseDefinition,
      inputs: [],
      steps: [
        {
          kind: "action",
          stepId: "find",
          actionDefinitionId: "queryEntities",
          description: "",
          inputs: query
            ? {
                query: {
                  kind: "constant",
                  payload: { kind: "EntityQuery", value: query },
                },
              }
            : {},
        },
      ],
    });

    it("accepts a step without a query, which matches every entity by default", () => {
      expect(diagnosticsOf(queryEntitiesDefinition())).toEqual([]);
    });

    it.each([1, maxEntitiesPerStep])("accepts a limit of %s", (limit) => {
      expect(
        diagnosticsOf(queryEntitiesDefinition({ filter: { all: [] }, limit })),
      ).toEqual([]);
    });

    it.each([0, maxEntitiesPerStep + 1])(
      "rejects a limit of %s at the limit",
      (limit) => {
        expect(
          validateFlowDefinition(
            queryEntitiesDefinition({ filter: { all: [] }, limit }),
          ).diagnostics,
        ).toEqual([
          {
            severity: "error",
            code: "invalidInput",
            message: "The limit must be a whole number from 1 to 100,000.",
            path: ["steps", 0, "inputs", "query", "payload", "value", "limit"],
          },
        ]);
      },
    );
  });
});

describe("addStepIdsToDiagnostics", () => {
  it("gives each problem the id of the innermost step it's in, and none to a problem outside every step", () => {
    const flowDefinition = {
      ...baseDefinition,
      inputs: [
        ...baseDefinition.inputs,
        { ...baseDefinition.inputs[0], name: "unused" },
      ],
      steps: [
        answerStep("first"),
        {
          kind: "for-each",
          stepId: "each",
          description: "",
          over: { kind: "flow-input", inputName: "question" },
          collect: {
            stepId: "inner",
            outputName: "explanation",
            as: "explanations",
          },
          steps: [
            answerStep("inner", {
              question: { kind: "flow-input", inputName: "missing" },
            }),
          ],
        },
      ],
    };

    const { diagnostics } = validateFlowDefinition(flowDefinition);

    expect(
      addStepIdsToDiagnostics(flowDefinition, diagnostics).map(
        ({ code, stepId }) => ({ code, stepId }),
      ),
    ).toEqual(
      expect.arrayContaining([
        { code: "overNotArray", stepId: "each" },
        { code: "unknownFlowInput", stepId: "inner" },
        { code: "unusedFlowInput", stepId: undefined },
      ]),
    );
  });
});

describe("getOutputsAvailableToFlow", () => {
  /** `first`, then `each`, a for-each step over `questions` with `answer` inside it, collected as `explanations`. */
  const flowDefinition: FlowDefinition<string> = {
    ...baseDefinition,
    inputs: [
      ...baseDefinition.inputs,
      { name: "questions", payloadKind: "Text", array: true, required: true },
    ],
    steps: [
      {
        kind: "action",
        stepId: "first",
        actionDefinitionId: "answerQuestion",
        description: "",
        inputs: { question: { kind: "flow-input", inputName: "question" } },
      },
      {
        kind: "for-each",
        stepId: "each",
        description: "",
        over: { kind: "flow-input", inputName: "questions" },
        collect: {
          stepId: "answer",
          outputName: "explanation",
          as: "explanations",
        },
        steps: [
          {
            kind: "action",
            stepId: "answer",
            actionDefinitionId: "answerQuestion",
            description: "",
            inputs: { question: { kind: "item" } },
          },
        ],
      },
    ],
  };

  it("offers the outputs a run has when it finishes: a for-each step's collected output, not those inside it", () => {
    expect(
      getOutputsAvailableToFlow(flowDefinition, "first", ["explanation"]),
    ).toEqual(["explanation"]);
    expect(
      getOutputsAvailableToFlow(flowDefinition, "each", [
        "explanation",
        "explanations",
      ]),
    ).toEqual(["explanations"]);
    expect(
      getOutputsAvailableToFlow(flowDefinition, "answer", ["explanation"]),
    ).toEqual([]);
  });

  it("leaves out an output the step doesn't have, and every output of a step that isn't there", () => {
    expect(
      getOutputsAvailableToFlow(flowDefinition, "first", [
        "explanation",
        "missing",
      ]),
    ).toEqual(["explanation"]);
    expect(
      getOutputsAvailableToFlow(flowDefinition, "gone", ["explanation"]),
    ).toEqual([]);
  });

  it("offers an output whose name a flow output already has, as marking it numbers the name", () => {
    expect(
      getOutputsAvailableToFlow(
        {
          ...flowDefinition,
          outputs: [
            { name: "explanation", stepId: "each", outputName: "explanations" },
          ],
        },
        "first",
        ["explanation"],
      ),
    ).toEqual(["explanation"]);
  });
});
