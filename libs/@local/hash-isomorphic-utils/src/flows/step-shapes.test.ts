import { describe, expect, it } from "vitest";

import {
  type ActionDefinitions,
  createStepShapeResolver,
} from "./step-shapes.js";
import { allPayloadKinds } from "./types.js";
import {
  type FlowDefinitionDiagnostic,
  validateFlowDefinition,
} from "./validate-flow-definition.js";

import type {
  ActionDefinition,
  FlowActionDefinitionId,
  FlowDefinition,
  StepDefinition,
  StepInputSource,
} from "./types.js";

/**
 * The actions these tests' flows use, given to the resolver and validator in place of the codebase's.
 */
const testActionDefinitions = Object.fromEntries(
  (
    [
      {
        actionDefinitionId: "research",
        inputs: [],
        outputs: [
          {
            name: "entities",
            payloadKind: "PersistedEntityMetadata",
            array: true,
            required: true,
          },
        ],
      },
      {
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
      },
      {
        actionDefinitionId: "findOne",
        inputs: [
          {
            name: "items",
            oneOfPayloadKinds: allPayloadKinds,
            array: true,
            required: true,
          },
          {
            name: "fallback",
            kindFrom: "items",
            array: false,
            required: false,
          },
        ],
        outputs: [
          { name: "match", kindFrom: "items", array: false, required: false },
        ],
      },
      {
        actionDefinitionId: "pick",
        inputs: [
          {
            name: "items",
            oneOfPayloadKinds: allPayloadKinds,
            array: true,
            required: true,
          },
        ],
        outputs: [
          { name: "first", kindFrom: "items", array: false, required: true },
        ],
      },
      {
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
      },
      {
        actionDefinitionId: "summarize",
        inputs: [
          {
            name: "entities",
            oneOfPayloadKinds: ["PersistedEntityMetadata"],
            array: true,
            required: true,
          },
        ],
        outputs: [],
      },
      {
        actionDefinitionId: "echo",
        inputs: [
          {
            name: "text",
            oneOfPayloadKinds: ["Text"],
            array: false,
            required: true,
          },
        ],
        outputs: [],
      },
    ] satisfies (Pick<
      ActionDefinition<FlowActionDefinitionId>,
      "inputs" | "outputs"
    > & { actionDefinitionId: string })[]
  ).map((definition) => [
    definition.actionDefinitionId,
    {
      ...definition,
      kind: "action",
      name: definition.actionDefinitionId,
      description: "",
    } as unknown as ActionDefinition<FlowActionDefinitionId>,
  ]),
) satisfies ActionDefinitions;

const step = (
  stepId: string,
  actionDefinitionId: string,
  inputs: Record<string, StepInputSource> = {},
): StepDefinition<string> => ({
  kind: "action",
  stepId,
  actionDefinitionId,
  description: "",
  inputs,
});

const outputOf = (
  stepId: string,
  outputName: string,
): Extract<StepInputSource, { kind: "step-output" }> => ({
  kind: "step-output",
  stepId,
  outputName,
});

const flowWith = (steps: StepDefinition<string>[]): FlowDefinition<string> => ({
  name: "Test",
  description: "A flow for testing derived kinds",
  inputs: [],
  steps,
  outputs: [],
});

const diagnosticsOf = (flowDefinition: FlowDefinition<string>) =>
  validateFlowDefinition(flowDefinition, {
    actionDefinitions: testActionDefinitions,
  }).diagnostics.map(
    ({ severity, code, path }): Omit<FlowDefinitionDiagnostic, "message"> => ({
      severity,
      code,
      path,
    }),
  );

describe("outputs that take their kind from an input", () => {
  it("take the kind connected to the input, with their own array-ness", () => {
    const flow = flowWith([
      step("research", "research"),
      step("filter", "filter", { items: outputOf("research", "entities") }),
      step("find", "findOne", { items: outputOf("filter", "matches") }),
    ]);

    const shapes = createStepShapeResolver(flow, testActionDefinitions);

    expect(shapes.getStepOutputShape("filter", "matches")).toEqual({
      payloadKind: "PersistedEntityMetadata",
      array: true,
      required: true,
    });
    expect(shapes.getStepOutputShape("find", "match")).toEqual({
      payloadKind: "PersistedEntityMetadata",
      array: false,
      required: false,
    });
  });

  it("resolve through a for-each step's items and collected output", () => {
    const flow = flowWith([
      step("research", "research"),
      {
        kind: "for-each",
        stepId: "each",
        description: "",
        over: outputOf("research", "entities"),
        steps: [
          step("filter", "filter", { items: { kind: "item", wrap: true } }),
        ],
        collect: { stepId: "filter", outputName: "matches", as: "allMatches" },
      },
    ]);

    expect(
      createStepShapeResolver(flow, testActionDefinitions).getStepOutputShape(
        "each",
        "allMatches",
      ),
    ).toEqual({
      payloadKind: "PersistedEntityMetadata",
      array: true,
      required: true,
    });
    expect(diagnosticsOf(flow)).toEqual([]);
  });

  it("are checked against the steps they feed", () => {
    expect(
      diagnosticsOf(
        flowWith([
          step("research", "research"),
          step("filter", "filter", { items: outputOf("research", "entities") }),
          step("summarize", "summarize", {
            entities: outputOf("filter", "matches"),
          }),
        ]),
      ),
    ).toEqual([]);

    expect(
      diagnosticsOf(
        flowWith([
          step("research", "research"),
          step("find", "findOne", { items: outputOf("research", "entities") }),
          step("echo", "echo", {
            text: { ...outputOf("find", "match"), whenMissing: "skip" },
          }),
        ]),
      ),
    ).toEqual([
      {
        severity: "error",
        code: "incompatibleConnection",
        path: ["steps", 2, "inputs", "text"],
      },
    ]);
  });

  it("are reported as unresolved once, only when the input they take their kind from is optional and not connected", () => {
    /* Nothing downstream of the unresolved output is reported again. */
    expect(
      diagnosticsOf(
        flowWith([
          step("pick", "pickIfGiven"),
          step("echo", "echo", {
            text: { ...outputOf("pick", "first"), whenMissing: "skip" },
          }),
        ]),
      ),
    ).toEqual([
      {
        severity: "error",
        code: "unresolvedKind",
        path: ["steps", 0, "inputs"],
      },
    ]);

    /* An unconnected required input is reported as missing instead. */
    expect(diagnosticsOf(flowWith([step("filter", "filter")]))).toEqual([
      {
        severity: "error",
        code: "missingInput",
        path: ["steps", 0, "inputs", "items"],
      },
    ]);
  });

  it("don't resolve when their kind leads back to themselves", () => {
    const flow = flowWith([
      step("first", "filter", { items: outputOf("second", "matches") }),
      step("second", "filter", { items: outputOf("first", "matches") }),
    ]);

    expect(
      createStepShapeResolver(flow, testActionDefinitions).getStepOutputShape(
        "first",
        "matches",
      ),
    ).toBeNull();
    expect(diagnosticsOf(flow)).toContainEqual(
      expect.objectContaining({ code: "cycle" }),
    );
  });
});

describe("inputs that take their kind from another input", () => {
  it("must be given a value of the connected kind", () => {
    expect(
      diagnosticsOf(
        flowWith([
          step("research", "research"),
          step("first", "pick", { items: outputOf("research", "entities") }),
          step("find", "findOne", {
            items: outputOf("research", "entities"),
            fallback: outputOf("first", "first"),
          }),
        ]),
      ),
    ).toEqual([]);

    expect(
      diagnosticsOf(
        flowWith([
          step("research", "research"),
          step("find", "findOne", {
            items: outputOf("research", "entities"),
            fallback: {
              kind: "constant",
              payload: { kind: "Text", value: "none" },
            },
          }),
        ]),
      ),
    ).toEqual([
      {
        severity: "error",
        code: "kindMismatch",
        path: ["steps", 1, "inputs", "fallback"],
      },
    ]);
  });
});

describe("values that may be missing", () => {
  const entities = outputOf("research", "entities");
  const onPathMatches = outputOf("onPath", "matches");

  /* `onPath` is on a path from `find`, which a run may not take. `end` has no lines into it. */
  const flow = flowWith([
    step("research", "research"),
    step("find", "findOne", { items: entities }),
    {
      ...step("onPath", "filter", { items: entities }),
      runAfter: [{ stepId: "find", outputName: "match" }],
    },
    {
      ...step("afterPath", "filter", { items: onPathMatches }),
      runAfter: [{ stepId: "onPath" }],
    },
    {
      ...step("furtherDown", "filter", { items: onPathMatches }),
      runAfter: [{ stepId: "afterPath" }],
    },
    {
      ...step("rejoin", "filter", { items: entities }),
      runAfter: [{ stepId: "onPath" }, { stepId: "research" }],
    },
    {
      kind: "for-each",
      stepId: "each",
      description: "",
      over: entities,
      steps: [step("inEach", "filter", { items: onPathMatches })],
      collect: { stepId: "inEach", outputName: "matches", as: "all" },
      runAfter: [{ stepId: "onPath" }],
    },
    step("takesPath", "pick", { items: onPathMatches }),
    {
      ...step("afterTakesPath", "filter", { items: entities }),
      runAfter: [{ stepId: "takesPath" }],
    },
    step("withFallback", "pick", {
      items: { kind: "fallback", primary: onPathMatches, fallback: entities },
    }),
    step("end", "summarize", { entities }),
  ]);

  const { mayBeMissing } = createStepShapeResolver(flow, testActionDefinitions);
  const missing = (stepId: string, outputName: string, consumer = "end") =>
    mayBeMissing(outputOf(stepId, outputName), consumer);

  it("include an output its action may not give, and the outputs of a step a run may skip", () => {
    expect(missing("research", "entities")).toBe(false);
    expect(missing("find", "match")).toBe(true);
    expect(missing("onPath", "matches")).toBe(true);
    /* Skipped without a required input from a step that was skipped, unless it has a fallback that's always there. */
    expect(missing("takesPath", "first")).toBe(true);
    expect(missing("withFallback", "first")).toBe(false);
    /* A step where paths rejoin runs if either line into it was followed, and `research` always is. */
    expect(missing("rejoin", "matches")).toBe(false);
  });

  it("only skips an update for a missing attribute when the connection says to", () => {
    for (const skip of [false, true]) {
      const attributes: StepInputSource = {
        kind: "person-attributes",
        values: [
          {
            attribute: "company",
            from: {
              kind: "flow-input",
              inputName: "company",
              ...(skip ? { whenMissing: "skip" as const } : {}),
            },
          },
        ],
      };
      const resolver = createStepShapeResolver({
        ...flowWith([step("update", "updatePerson", { attributes })]),
        inputs: [
          {
            name: "company",
            payloadKind: "Text",
            array: false,
            required: false,
          },
        ],
      });

      expect(resolver.mayBeMissing(attributes, "update")).toBe(skip);
      expect(resolver.mayBeMissing(outputOf("update", "person"), "end")).toBe(
        skip,
      );
    }
  });

  it("keeps dependencies from other required inputs before and after a fallback is saved", () => {
    const pick = testActionDefinitions.pick!;
    const actions = {
      ...testActionDefinitions,
      pick: {
        ...pick,
        inputs: [...pick.inputs, { ...pick.inputs[0]!, name: "other" }],
      },
    };
    for (const items of [
      onPathMatches,
      { kind: "fallback", primary: onPathMatches, fallback: entities } as const,
    ]) {
      const resolver = createStepShapeResolver(
        {
          ...flow,
          steps: [
            ...flow.steps,
            step("both", "pick", { items, other: onPathMatches }),
          ],
        },
        actions,
      );
      expect(resolver.mayBeMissing(onPathMatches, "both", "items")).toBe(false);
    }
  });

  it("propagates skips through reversed branches only after every incoming line is skipped", () => {
    const after = (id: string, ...parents: string[]) => ({
      ...step(id, "research"),
      runAfter: parents.map((stepId) => ({ stepId })),
    });
    const reversed = flowWith([
      after("join", "left", "right", "right"),
      after("left", "branch"),
      after("right", "branch"),
      {
        ...step("branch", "research"),
        runAfter: [{ stepId: "start", outputName: "match" }],
      },
      step("start", "findOne"),
    ]);
    const resolver = createStepShapeResolver(reversed, testActionDefinitions);
    expect(resolver.mayBeMissing(outputOf("branch", "entities"), "join")).toBe(
      false,
    );
    expect(resolver.mayBeMissing(outputOf("left", "entities"), "join")).toBe(
      true,
    );
  });

  it("leave out a skipped step's outputs for the steps a run skips with it", () => {
    /* Only reached through `onPath`: directly, further down, or inside a for-each step that is. */
    expect(missing("onPath", "matches", "afterPath")).toBe(false);
    expect(missing("onPath", "matches", "furtherDown")).toBe(false);
    expect(missing("onPath", "matches", "inEach")).toBe(false);
    /* Also reached by a line that's always followed. */
    expect(missing("onPath", "matches", "rejoin")).toBe(true);
    /* An output the action may not give is missing for any step. */
    expect(missing("find", "match", "onPath")).toBe(true);
    /* Only reached after `takesPath`, which a run skips without the value it needs from `onPath`. */
    expect(missing("onPath", "matches", "afterTakesPath")).toBe(false);
    /* `takesPath` itself can still take another value for it. */
    expect(mayBeMissing(onPathMatches, "takesPath", "items")).toBe(true);
    // Giving a different input a fallback cannot satisfy the required items input.
    expect(mayBeMissing(onPathMatches, "takesPath", "other")).toBe(false);
  });
});
