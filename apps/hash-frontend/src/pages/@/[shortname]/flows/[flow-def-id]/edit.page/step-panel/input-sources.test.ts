import { describe, expect, it } from "vitest";

import { actionDefinitions } from "@local/hash-isomorphic-utils/flows/action-definitions";

import { findStep } from "../shared/find-step";
import { getUnfillableInputProblem } from "../shared/run-form";
import { actionStep, flowWith } from "../shared/step-fixtures";
import {
  flowInputTypes,
  getFallbackOptions,
  getInputTarget,
  getMissableValue,
  getNewFlowInput,
  getSourceLabel,
  getSourceOptions,
  setFallback,
} from "./input-sources";

import type { BaseUrl } from "@blockprotocol/type-system";
import type { FlowDefinition } from "@local/hash-isomorphic-utils/flows/types";

const explanationOf = (stepId: string) => ({
  kind: "step-output" as const,
  stepId,
  outputName: "explanation",
});

const answer = (
  stepId: string,
  options: Parameters<typeof actionStep>[1] = {},
) =>
  actionStep(stepId, {
    actionDefinitionId: "answerQuestion",
    description: stepId,
    ...options,
  });

const offeredFor = (
  flowDefinition: FlowDefinition<string>,
  stepId: string,
  inputName: string,
) => {
  const step = findStep(flowDefinition.steps, stepId)?.step;

  if (step?.kind !== "action") {
    throw new Error(`No action step "${stepId}"`);
  }

  const actionDefinition =
    actionDefinitions[
      step.actionDefinitionId as keyof typeof actionDefinitions
    ];
  const input = actionDefinition.inputs.find(({ name }) => name === inputName);

  if (!input) {
    throw new Error(`No input "${inputName}"`);
  }

  const { item, flowInputs, earlierSteps } = getSourceOptions({
    flowDefinition,
    stepId,
    target: getInputTarget({ flowDefinition, stepId, input, actionDefinition }),
    getItemName: (forEachStepId) => `${forEachStepId} item`,
  });

  return {
    item: item && {
      label: `${item.from} › ${item.label}`,
      source: item.source,
    },
    flowInputs: flowInputs.map(({ label, source }) => ({ label, source })),
    earlierSteps: earlierSteps.map(({ from, label }) => `${from} › ${label}`),
  };
};

describe("getSourceOptions", () => {
  /*
   * first → second ⇢ third (a data link) → fetch → later, with `list` (a for-each step) also before `fetch`, and
   * `loose` connected to nothing. `fetch` takes a URL: one required Text.
   */
  const flowDefinition: FlowDefinition<string> = {
    ...flowWith([
      answer("first"),
      answer("second", { runAfter: [{ stepId: "first" }] }),
      answer("third", { inputs: { question: explanationOf("second") } }),
      {
        kind: "for-each",
        stepId: "list",
        description: "list",
        over: { kind: "flow-input", inputName: "questions" },
        steps: [answer("inner", { inputs: { question: { kind: "item" } } })],
        collect: { stepId: "inner", outputName: "explanation", as: "all" },
      },
      actionStep("fetch", {
        actionDefinitionId: "getWebPageByUrl",
        runAfter: [{ stepId: "third" }, { stepId: "list" }],
      }),
      answer("later", { runAfter: [{ stepId: "fetch" }] }),
      answer("loose"),
    ]),
    inputs: [
      {
        name: "site",
        label: "Site",
        payloadKind: "Text",
        array: false,
        required: true,
      },
      { name: "count", payloadKind: "Number", array: false, required: true },
      { name: "notes", payloadKind: "Text", array: false, required: false },
      { name: "questions", payloadKind: "Text", array: true, required: true },
    ],
  };

  it("offers the outputs of every step the step runs after, directly or not, nearest first, and none after it or apart from it", () => {
    /*
     * Each answer step also gives `answer` (FormattedText) and `confidence` (a Number), and `list` gives a Text list:
     * none can feed one required Text. `sourceCode` (Text that may be missing) is offered with skip.
     */
    expect(offeredFor(flowDefinition, "fetch", "url").earlierSteps).toEqual([
      "third › Explanation",
      "third › Source code",
      "second › Explanation",
      "second › Source code",
      "first › Explanation",
      "first › Source code",
    ]);
  });

  it("offers only the flow inputs that can feed the input, under their label or name, skipping when optional feeds required", () => {
    expect(offeredFor(flowDefinition, "fetch", "url").flowInputs).toEqual([
      { label: "Site", source: { kind: "flow-input", inputName: "site" } },
      {
        label: "Notes",
        source: {
          kind: "flow-input",
          inputName: "notes",
          whenMissing: "skip",
        },
      },
    ]);

    /* An optional input takes values that may be missing without skipping its step. */
    expect(offeredFor(flowDefinition, "third", "context")).toEqual({
      item: null,
      flowInputs: [
        { label: "Site", source: { kind: "flow-input", inputName: "site" } },
        { label: "Notes", source: { kind: "flow-input", inputName: "notes" } },
      ],
      earlierSteps: [
        "second › Explanation",
        "second › Source code",
        "first › Explanation",
        "first › Source code",
      ],
    });
  });

  it("connects a step output that may be missing with skip only for a required input", () => {
    const sourcesFor = (stepId: string, required: boolean) => {
      const { flowInputs, earlierSteps } = getSourceOptions({
        flowDefinition,
        stepId,
        target: { oneOfPayloadKinds: ["Text"], array: false, required },
        getItemName: () => "item",
      });

      return [...flowInputs, ...earlierSteps].map(({ source }) =>
        [
          source.kind === "flow-input" ? source.inputName : source.kind,
          source.kind === "step-output" ? source.outputName : "",
          "whenMissing" in source ? source.whenMissing : "",
        ]
          .filter(Boolean)
          .join(" "),
      );
    };

    expect(sourcesFor("second", true)).toEqual([
      "site",
      "notes skip",
      "step-output explanation",
      "step-output sourceCode skip",
    ]);
    expect(sourcesFor("second", false)).toEqual([
      "site",
      "notes",
      "step-output explanation",
      "step-output sourceCode",
    ]);
  });

  it("offers an output that takes its kind from an input only once that input is picked", () => {
    const filtered = {
      ...flowDefinition,
      steps: [
        actionStep("picked", {
          actionDefinitionId: "filterList",
          description: "picked",
          inputs: { items: { kind: "flow-input", inputName: "questions" } },
        }),
        actionStep("unpicked", {
          actionDefinitionId: "filterList",
          description: "unpicked",
        }),
        actionStep("next", {
          actionDefinitionId: "filterList",
          runAfter: [{ stepId: "picked" }, { stepId: "unpicked" }],
        }),
      ],
    };

    expect(offeredFor(filtered, "next", "items")).toEqual({
      item: null,
      flowInputs: [
        {
          label: "Questions",
          source: { kind: "flow-input", inputName: "questions" },
        },
      ],
      earlierSteps: ["picked › Matching", "picked › Non matching"],
    });
  });
});

describe("fallbacks", () => {
  /* `fetch` takes a URL, which second's source code may be missing. */
  const flowDefinition: FlowDefinition<string> = {
    ...flowWith([
      answer("first"),
      answer("second", { runAfter: [{ stepId: "first" }] }),
      actionStep("fetch", {
        actionDefinitionId: "getWebPageByUrl",
        runAfter: [{ stepId: "second" }],
      }),
    ]),
    inputs: [
      { name: "backup", payloadKind: "Text", array: false, required: false },
      { name: "count", payloadKind: "Number", array: false, required: true },
    ],
  };
  const sourceCode = {
    kind: "step-output" as const,
    stepId: "second",
    outputName: "sourceCode",
  };

  it("offers values of the same kind as the value, other than itself, whether or not they may be missing", () => {
    const options = getSourceOptions({
      flowDefinition,
      stepId: "fetch",
      target: { oneOfPayloadKinds: ["Text"], array: false, required: true },
      getItemName: () => "item",
    });

    expect(
      getFallbackOptions({
        sources: options,
        value: sourceCode,
        valueShape: { payloadKind: "Text", array: false, required: false },
      }).map(({ from, label }) => `${from} › ${label}`),
    ).toEqual([
      "Start · Flow inputs › Backup",
      "second › Explanation",
      "first › Explanation",
      "first › Source code",
    ]);
  });

  it("offers the item of the for-each step the input's step is in", () => {
    const inForEach: FlowDefinition<string> = {
      ...flowWith([
        {
          kind: "for-each",
          stepId: "each",
          description: "each",
          over: { kind: "flow-input", inputName: "urls" },
          steps: [
            answer("second"),
            actionStep("fetch", {
              actionDefinitionId: "getWebPageByUrl",
              runAfter: [{ stepId: "second" }],
            }),
          ],
        },
      ]),
      inputs: [
        { name: "urls", payloadKind: "Text", array: true, required: true },
      ],
    };

    expect(
      getFallbackOptions({
        sources: getSourceOptions({
          flowDefinition: inForEach,
          stepId: "fetch",
          target: { oneOfPayloadKinds: ["Text"], array: false, required: true },
          getItemName: () => "URL",
        }),
        value: sourceCode,
        valueShape: { payloadKind: "Text", array: false, required: false },
      }).map(({ source }) => source),
    ).toEqual([
      { kind: "item" },
      { kind: "step-output", stepId: "second", outputName: "explanation" },
    ]);
  });

  it("saves a value with its fallback, read and wrapped as the value is, and skips without one", () => {
    const backup = { kind: "flow-input" as const, inputName: "backup" };

    expect(
      setFallback(getMissableValue({ ...sourceCode, whenMissing: "skip" })!, {
        ...backup,
        wrap: true,
      }),
    ).toEqual({ kind: "fallback", primary: sourceCode, fallback: backup });
    expect(setFallback({ kind: "item", wrap: true }, backup)).toEqual({
      kind: "fallback",
      primary: { kind: "item", wrap: true },
      fallback: { ...backup, wrap: true },
    });
    expect(
      setFallback(
        getMissableValue({
          kind: "fallback",
          primary: sourceCode,
          fallback: backup,
        })!,
        null,
      ),
    ).toEqual({ ...sourceCode, whenMissing: "skip" });
  });
});

describe("getSourceOptions inside a for-each step", () => {
  /*
   * `first` → `list`, a for-each step over `first`'s entities, with `before` → `inner` inside it, and `after` a step
   * inside that `inner` runs before. `loose` is outside, connected to nothing.
   */
  const flowDefinition: FlowDefinition<string> = {
    ...flowWith([
      actionStep("first", {
        actionDefinitionId: "queryEntities",
        description: "first",
      }),
      answer("loose"),
      {
        kind: "for-each",
        stepId: "list",
        description: "list",
        over: { kind: "step-output", stepId: "first", outputName: "entities" },
        runAfter: [{ stepId: "first" }],
        steps: [
          answer("before"),
          actionStep("inner", {
            actionDefinitionId: "draftMessage",
            runAfter: [{ stepId: "before" }],
          }),
          answer("after", { runAfter: [{ stepId: "inner" }] }),
        ],
      },
    ]),
    inputs: [
      { name: "topic", payloadKind: "Text", array: false, required: true },
    ],
  };

  it("offers the steps before it inside, then those before the for-each step, and none after it or apart from it", () => {
    expect(offeredFor(flowDefinition, "inner", "instructions")).toEqual({
      item: null,
      flowInputs: [
        { label: "Topic", source: { kind: "flow-input", inputName: "topic" } },
      ],
      earlierSteps: ["before › Explanation", "before › Source code"],
    });
  });

  it("offers the item whole, wrapped into a list for an input that takes one", () => {
    expect(offeredFor(flowDefinition, "inner", "entities")).toEqual({
      item: {
        label: "list › list item",
        source: { kind: "item", wrap: true },
      },
      flowInputs: [],
      earlierSteps: ["first › Entities"],
    });
  });

  it("offers no item while the for-each step has no list", () => {
    const withoutList = structuredClone(flowDefinition);
    const list = withoutList.steps[2];

    if (list?.kind === "for-each") {
      delete list.over;
    }

    expect(offeredFor(withoutList, "inner", "entities").item).toBeNull();
  });
});

describe("getNewFlowInput", () => {
  it("names a new flow input after the input, apart from the flow's other inputs and those steps still refer to, in a kind the input takes", () => {
    const flowDefinition: FlowDefinition<string> = {
      /* `url3` was removed, but a step still refers to it. */
      ...flowWith([
        answer("ask", {
          inputs: { question: { kind: "flow-input", inputName: "url3" } },
        }),
      ]),
      inputs: [
        { name: "url", payloadKind: "Text", array: false, required: true },
        { name: "url2", payloadKind: "Text", array: false, required: true },
      ],
    };

    expect(
      getNewFlowInput({
        flowDefinition,
        inputName: "url",
        target: { oneOfPayloadKinds: ["Text"], array: false, required: true },
      }),
    ).toEqual({
      name: "url4",
      label: "Url 4",
      payloadKind: "Text",
      array: false,
      required: true,
    });
    expect(
      getNewFlowInput({
        flowDefinition,
        inputName: "since",
        target: {
          oneOfPayloadKinds: ["DateTime", "Date"],
          array: true,
          required: false,
        },
      }),
    ).toEqual({
      name: "since",
      label: "Since",
      payloadKind: "DateTime",
      array: true,
      required: false,
    });
  });
});

describe("getSourceLabel", () => {
  it("names a for-each's item after the for-each, as a step's output is after its step", () => {
    const forEach = (description: string) =>
      flowWith([
        {
          kind: "for-each",
          stepId: "each",
          description,
          over: { kind: "flow-input", inputName: "suppliers" },
          steps: [answer("inner", { inputs: { question: { kind: "item" } } })],
          collect: { stepId: "inner", outputName: "explanation", as: "all" },
        },
      ]);
    const item = { kind: "item" as const };
    const scope = { stepId: "each", itemName: "Supplier" };

    expect(getSourceLabel(forEach("Check suppliers"), item, scope)).toBe(
      "Check suppliers › Supplier",
    );
    expect(getSourceLabel(forEach(""), item, scope)).toBe(
      "For each › Supplier",
    );
  });

  it("names a Read entity output after its picked property when its title is known", () => {
    const emailUrl =
      "https://example.com/@acme/types/property-type/contact-email/" as BaseUrl;
    const flow = flowWith([
      {
        kind: "action",
        stepId: "read",
        actionDefinitionId: "readEntity",
        description: "Read the contact's email",
        position: { x: 0, y: 0 },
        typeArguments: { T: "Text" },
        inputs: {
          property: {
            kind: "constant",
            payload: {
              kind: "EntityProperty",
              value: {
                kind: "entityProperty",
                propertyTypeBaseUrl: emailUrl,
              },
            },
          },
        },
      },
      answer("use", { runAfter: [{ stepId: "read" }] }),
    ]);
    const source = {
      kind: "step-output" as const,
      stepId: "read",
      outputName: "value",
      whenMissing: "skip" as const,
    };
    const titles = new Map([[emailUrl, "Contact Email"]]);

    expect(
      getSourceOptions({
        flowDefinition: flow,
        stepId: "use",
        target: { oneOfPayloadKinds: ["Text"], array: false, required: true },
        getItemName: () => "item",
        propertyTitles: titles,
      }).earlierSteps.map(({ from, label }) => `${from} › ${label}`),
    ).toEqual(["Read the contact's email › Contact Email"]);
    expect(getSourceLabel(flow, source, undefined, titles)).toBe(
      "Read the contact's email › Contact Email",
    );
    expect(getSourceLabel(flow, source, undefined)).toBe(
      "Read the contact's email › Value",
    );
  });
});

describe("flowInputTypes", () => {
  it("offers an entity and a list of entities, and only types the run form can fill in", () => {
    expect(flowInputTypes).toContainEqual({
      payloadKind: "EntityId",
      array: false,
    });
    expect(flowInputTypes).toContainEqual({
      payloadKind: "EntityId",
      array: true,
    });

    for (const type of flowInputTypes) {
      expect(
        getUnfillableInputProblem([{ name: "input", required: true, ...type }]),
      ).toBeNull();
    }
  });
});
