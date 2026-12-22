import { describe, expect, it, vi } from "vitest";

import { createFlowEditor, type FlowEditor } from "./flow-editor.js";

import type { FlowDefinition, ValueSource } from "./types.js";

const explanationOf = (stepId: string): ValueSource => ({
  kind: "step-output",
  stepId,
  outputName: "explanation",
});

/**
 * `first` → `second` → `each`, a for-each step with a nested step called `answerQuestion`, which nothing outside the
 * for-each step refers to.
 */
const flowDefinition: FlowDefinition = {
  name: "Answers",
  description: "Answers a question, then each of a list of questions",
  inputs: [
    { name: "question", payloadKind: "Text", array: false, required: true },
    { name: "questions", payloadKind: "Text", array: true, required: true },
  ],
  steps: [
    {
      kind: "action",
      stepId: "first",
      actionDefinitionId: "answerQuestion",
      description: "",
      inputs: { question: { kind: "flow-input", inputName: "question" } },
      position: { x: 0, y: 0 },
    },
    {
      kind: "action",
      stepId: "second",
      actionDefinitionId: "answerQuestion",
      description: "",
      inputs: { question: explanationOf("first") },
      position: { x: 300, y: 0 },
      runAfter: [{ stepId: "first" }],
    },
    {
      kind: "for-each",
      stepId: "each",
      description: "",
      over: { kind: "flow-input", inputName: "questions" },
      runAfter: [{ stepId: "second" }],
      steps: [
        {
          kind: "action",
          stepId: "answer",
          actionDefinitionId: "answerQuestion",
          description: "",
          inputs: {
            question: { kind: "item" },
            context: explanationOf("first"),
          },
          position: { x: 20, y: 20 },
          runAfter: [{ stepId: "first" }],
        },
        {
          kind: "action",
          stepId: "answerQuestion",
          actionDefinitionId: "answerQuestion",
          description: "",
          inputs: { question: explanationOf("answer") },
        },
      ],
      collect: {
        stepId: "answer",
        outputName: "explanation",
        as: "explanations",
      },
    },
  ],
  outputs: [
    { name: "explanations", stepId: "each", outputName: "explanations" },
  ],
};

const loadFlow = () => createFlowEditor(structuredClone(flowDefinition));

const stepOf = (editor: FlowEditor, stepId: string) =>
  editor.getState().flowDefinition.steps.find((step) => step.stepId === stepId);

const problemCodesOf = (editor: FlowEditor, stepId: string) =>
  editor
    .getState()
    .problemsByStepId.get(stepId)
    ?.map(({ code }) => code);

describe("createFlowEditor", () => {
  it("keeps for-each steps and their nested steps exactly as they were through edits to other steps", () => {
    const editor = loadFlow();

    const added = editor.addStep("answerQuestion", { after: "second" });
    editor.moveStep("first", { x: 10, y: 10 });
    editor.setInputSource(added, "question", explanationOf("second"));
    editor.addConnection({ from: added, to: "first" });
    editor.removeConnection({ from: added, to: "first" });
    editor.removeStep(added);
    editor.moveStep("each", { x: 600, y: 0 });

    expect(stepOf(editor, "each")).toStrictEqual({
      ...flowDefinition.steps[2],
      position: { x: 600, y: 0 },
    });
  });

  it("loads a definition with no problems, and leaves that state as it was through edits", () => {
    const editor = loadFlow();
    const loaded = editor.getState();

    const added = editor.addStep("answerQuestion", {
      into: { from: "first", to: "second" },
      position: { x: 150, y: 0 },
    });
    editor.moveStep("first", { x: 10, y: 10 });
    editor.setInputSource("second", "question", null);
    editor.addConnection({ from: added, to: "each" });
    editor.setStepDescription("second", "Answers again");
    editor.setName("Answers, renamed");
    editor.addFlowInput({
      name: "context",
      payloadKind: "Text",
      array: false,
      required: false,
    });
    editor.markFlowOutput("second", "explanation");
    editor.unmarkFlowOutput("each", "explanations");
    editor.updateFlowInput("question", { label: "Question", required: false });
    editor.removeFlowInput("questions");
    editor.removeStep("first");
    editor.disconnectStep("each");

    expect(editor.getState()).not.toBe(loaded);
    expect(loaded).toStrictEqual({
      flowDefinition,
      problemsByStepId: new Map(),
      attributeErrorsByStep: new Map(),
      flowProblems: [],
    });
  });

  describe("adding a step", () => {
    it("adds a step with no inputs yet, after the given step or on its own", () => {
      const editor = loadFlow();

      const after = editor.addStep("webSearch", {
        after: "first",
        position: { x: 300, y: 200 },
      });
      const alone = editor.addStep("webSearch", { position: { x: 0, y: 400 } });

      expect(stepOf(editor, after)).toStrictEqual({
        kind: "action",
        stepId: "webSearch",
        actionDefinitionId: "webSearch",
        description: "",
        inputs: {},
        position: { x: 300, y: 200 },
        runAfter: [{ stepId: "first" }],
      });
      expect(stepOf(editor, alone)).toStrictEqual({
        kind: "action",
        stepId: "webSearch2",
        actionDefinitionId: "webSearch",
        description: "",
        inputs: {},
        position: { x: 0, y: 400 },
      });
    });

    it("inserts a step into a connection only for ordering, leaving data inputs as they were", () => {
      const editor = loadFlow();

      const stepId = editor.addStep("webSearch", {
        into: { from: "first", to: "second" },
      });

      expect(stepOf(editor, stepId)?.runAfter).toEqual([{ stepId: "first" }]);
      expect(stepOf(editor, "second")).toStrictEqual({
        ...flowDefinition.steps[1],
        runAfter: [{ stepId }],
      });
    });

    it("keeps the step's other connections in place when inserting into one", () => {
      const editor = loadFlow();

      editor.addConnection({ from: "first", to: "each" });
      const stepId = editor.addStep("webSearch", {
        into: { from: "second", to: "each" },
      });

      expect(stepOf(editor, "each")?.runAfter).toEqual([
        { stepId },
        { stepId: "first" },
      ]);
    });

    it("gives ids that are unique across nested steps, and not used by references to removed steps", () => {
      const editor = loadFlow();

      /* A step nested in the for-each step is called `answerQuestion`. */
      expect(editor.addStep("answerQuestion", { after: "first" })).toBe(
        "answerQuestion2",
      );

      editor.setInputSource("second", "context", {
        kind: "step-output",
        stepId: "answerQuestion2",
        outputName: "explanation",
      });
      editor.removeStep("answerQuestion2");

      /* `second` still takes its context from the removed step, which a new step must not provide. */
      expect(editor.addStep("answerQuestion", { after: "first" })).toBe(
        "answerQuestion3",
      );

      /* Nor the value of one of an entity's properties. */
      const create = editor.addStep("createEntity", { after: "first" });
      editor.setInputSource(create, "properties", {
        kind: "properties",
        values: [
          {
            propertyBaseUrl: "https://example.com/types/property-type/bio/",
            dataTypeId: "https://example.com/types/data-type/text/v/1",
            from: explanationOf("answerQuestion3"),
          },
        ],
      });
      editor.removeStep("answerQuestion3");

      expect(editor.addStep("answerQuestion", { after: "first" })).toBe(
        "answerQuestion4",
      );
    });
  });

  describe("removing a step", () => {
    it("drops every connection to and from it, at any depth", () => {
      const editor = loadFlow();

      editor.addConnection({ from: "first", to: "each" });
      editor.removeStep("first");

      const [second, each] = editor.getState().flowDefinition.steps;

      expect(second?.stepId).toBe("second");
      expect(second).not.toHaveProperty("runAfter");
      expect(each?.runAfter).toEqual([{ stepId: "second" }]);
      expect(each?.kind === "for-each" && each.steps[0]).not.toHaveProperty(
        "runAfter",
      );
    });

    it("keeps inputs that took values from it, and lists them as problems of the steps they're in", () => {
      const editor = loadFlow();

      editor.removeStep("first");

      expect(stepOf(editor, "second")).toMatchObject({
        inputs: { question: explanationOf("first") },
      });
      expect(problemCodesOf(editor, "second")).toEqual(["unknownStep"]);
      expect(problemCodesOf(editor, "answer")).toEqual(["unknownStep"]);
      expect(editor.getState().problemsByStepId.size).toBe(2);
    });

    it("lists problems outside every step separately, such as a flow input no step uses any more", () => {
      const editor = loadFlow();

      editor.removeStep("each");

      expect(
        editor.getState().flowDefinition.steps.map(({ stepId }) => stepId),
      ).toEqual(["first", "second"]);
      expect(editor.getState().flowProblems).toMatchObject([
        { code: "unusedFlowInput", path: ["inputs", 1] },
      ]);
    });

    it("drops the flow outputs it or a step inside it gives, keeping the others", () => {
      const editor = createFlowEditor({
        ...structuredClone(flowDefinition),
        outputs: [
          { name: "first", stepId: "first", outputName: "explanation" },
          { name: "explanations", stepId: "each", outputName: "explanations" },
          { name: "answer", stepId: "answer", outputName: "explanation" },
        ],
      });

      editor.removeStep("each");

      expect(editor.getState().flowDefinition.outputs).toStrictEqual([
        { name: "first", stepId: "first", outputName: "explanation" },
      ]);
    });
  });

  describe("restoring a removed step", () => {
    /** The flow with a flow output before the for-each step's, so restored outputs must go back to their index. */
    const withOutputs: FlowDefinition = {
      ...flowDefinition,
      outputs: [
        { name: "first", stepId: "first", outputName: "explanation" },
        ...flowDefinition.outputs,
      ],
    };

    it.each([
      [
        "a step nothing runs after or reads, inside a for-each step",
        "answerQuestion",
      ],
      ["a step with connections to and from it, between two others", "second"],
      [
        "a step giving a flow output, run after and read from inside a for-each step",
        "first",
      ],
      ["a for-each step with steps inside, giving a flow output", "each"],
      ["the step a for-each step collects from", "answer"],
    ])("puts back %s as it was, as an edit", (_case, stepId) => {
      const editor = createFlowEditor(structuredClone(withOutputs));
      const removal = editor.removeStep(stepId);
      const listener = vi.fn();
      editor.subscribe(listener);

      editor.restoreStep(removal);

      expect(editor.getState().flowDefinition).toStrictEqual(withOutputs);
      expect(editor.getState().problemsByStepId).toEqual(new Map());
      expect(listener).toHaveBeenCalledExactlyOnceWith({ edited: true });
    });

    it("keeps the edits made since the step was removed", () => {
      const editor = loadFlow();
      const removal = editor.removeStep("second");

      editor.moveStep("first", { x: 10, y: 10 });
      const added = editor.addStep("answerQuestion", { after: "first" });
      editor.addConnection({ from: added, to: "each" });

      editor.restoreStep(removal);

      const { steps } = editor.getState().flowDefinition;

      expect(steps.map(({ stepId }) => stepId)).toEqual([
        "first",
        "second",
        "each",
        added,
      ]);
      expect(stepOf(editor, "first")?.position).toEqual({ x: 10, y: 10 });
      expect(stepOf(editor, "second")).toStrictEqual(flowDefinition.steps[1]);
      expect(stepOf(editor, "each")?.runAfter).toEqual([
        { stepId: "second" },
        { stepId: added },
      ]);
    });

    it.each(["each", null])(
      "keeps the path destination set to %s after the step was removed",
      (target) => {
        const editor = loadFlow();
        const check = editor.addStep("if", { after: "first" });
        editor.setPathTarget(check, "true", "second");
        const removed = editor.removeStep("second");
        editor.setPathTarget(check, "true", "each");

        if (target === null) {
          editor.setPathTarget(check, "true", null);
        }

        editor.restoreStep(removed);

        expect(stepOf(editor, "second")?.runAfter).toEqual([
          { stepId: "first" },
        ]);
        expect(
          (stepOf(editor, "each")?.runAfter ?? []).filter(
            ({ stepId }) => stepId === check,
          ),
        ).toEqual(
          target === null ? [] : [{ stepId: check, outputName: "true" }],
        );
      },
    );

    it("doesn't give a removed step's id to a new step, so the removed step can still be restored", () => {
      const editor = loadFlow();
      const removal = editor.removeStep("answerQuestion");

      /* Nothing refers to the removed step, so only its removal keeps its id from being reused. */
      expect(editor.addStep("answerQuestion", { after: "first" })).toBe(
        "answerQuestion2",
      );

      editor.restoreStep(removal);

      expect(stepOf(editor, "each")).toStrictEqual(flowDefinition.steps[2]);
    });

    it("leaves a for-each step collecting what it was set to collect since, and renames a flow output whose name was taken since", () => {
      const editor = createFlowEditor({
        ...structuredClone(flowDefinition),
        outputs: [
          { name: "explanation", stepId: "first", outputName: "explanation" },
        ],
      });
      const removedFirst = editor.removeStep("first");
      const removedAnswer = editor.removeStep("answer");

      editor.setForEachCollect("each", {
        stepId: "answerQuestion",
        outputName: "explanation",
      });
      editor.markFlowOutput("second", "explanation");

      editor.restoreStep(removedAnswer);
      editor.restoreStep(removedFirst);

      expect(stepOf(editor, "each")).toMatchObject({
        collect: {
          stepId: "answerQuestion",
          outputName: "explanation",
          as: "collectedExplanation",
        },
      });
      expect(editor.getState().flowDefinition.outputs).toStrictEqual([
        { name: "explanation 2", stepId: "first", outputName: "explanation" },
        { name: "explanation", stepId: "second", outputName: "explanation" },
      ]);
    });

    it("rejects restoring a step twice, or into a for-each step that's gone, leaving the flow as it was", () => {
      const editor = loadFlow();
      const removal = editor.removeStep("answer");

      editor.restoreStep(removal);
      const restored = editor.getState();

      expect(() => editor.restoreStep(removal)).toThrow(/answer/);
      expect(editor.getState()).toBe(restored);

      const removedAgain = editor.removeStep("answer");
      editor.removeStep("each");
      const withoutEach = editor.getState();

      expect(() => editor.restoreStep(removedAgain)).toThrow(/each/);
      expect(editor.getState()).toBe(withoutEach);
    });
  });

  describe("setting an input's source", () => {
    it("sets a flow input, an earlier step's output, or a fixed value", () => {
      const editor = loadFlow();

      const stepId = editor.addStep("answerQuestion", { after: "second" });
      editor.setInputSource(stepId, "question", {
        kind: "flow-input",
        inputName: "question",
      });
      editor.setInputSource(stepId, "context", explanationOf("second"));
      editor.setInputSource(stepId, "question", {
        kind: "constant",
        payload: { kind: "Text", value: "What next?" },
      });

      expect(stepOf(editor, stepId)).toMatchObject({
        inputs: {
          question: {
            kind: "constant",
            payload: { kind: "Text", value: "What next?" },
          },
          context: explanationOf("second"),
        },
      });
      expect(editor.getState().problemsByStepId.size).toBe(0);
    });

    it("clears an input, listing every problem of the step on it", () => {
      const editor = loadFlow();

      editor.setInputSource("second", "context", explanationOf("missing"));
      editor.setInputSource("second", "question", null);

      expect(stepOf(editor, "second")).toMatchObject({
        inputs: { context: explanationOf("missing") },
      });
      expect(problemCodesOf(editor, "second")).toEqual([
        "unknownStep",
        "missingInput",
      ]);
    });
  });

  describe("setting a type argument", () => {
    it("gives the step's output its kind, keeping the inputs connected to it, which list a kind they can't take", () => {
      const editor = loadFlow();
      const read = editor.addStep("readEntity", { after: "second" });

      expect(problemCodesOf(editor, read)).toContain("invalidTypeArgument");

      editor.setTypeArgument(read, "T", "Text");
      const answer = editor.addStep("answerQuestion", { after: read });
      const value: ValueSource = {
        kind: "step-output",
        stepId: read,
        outputName: "value",
        whenMissing: "skip",
      };
      editor.setInputSource(answer, "question", value);

      expect(problemCodesOf(editor, read)).not.toContain("invalidTypeArgument");
      expect(problemCodesOf(editor, answer)).toBeUndefined();

      editor.setTypeArgument(read, "T", "Number");

      expect(stepOf(editor, read)).toMatchObject({
        typeArguments: { T: "Number" },
      });
      expect(stepOf(editor, answer)).toMatchObject({
        inputs: { question: value },
      });
      expect(problemCodesOf(editor, answer)).toEqual([
        "incompatibleConnection",
      ]);
    });
  });

  describe("setting a step's description", () => {
    it("sets the description of an action step or a for-each step, leaving the steps inside it as they were", () => {
      const editor = loadFlow();

      editor.setStepDescription("second", "Answer the follow-up");
      editor.setStepDescription("each", "Answer every question");

      expect(stepOf(editor, "second")).toStrictEqual({
        ...flowDefinition.steps[1],
        description: "Answer the follow-up",
      });
      expect(stepOf(editor, "each")).toStrictEqual({
        ...flowDefinition.steps[2],
        description: "Answer every question",
      });
      expect(stepOf(editor, "first")?.description).toBe("");
    });
  });

  describe("renaming the flow", () => {
    it("changes only the flow's name, as an edit", () => {
      const editor = loadFlow();
      const listener = vi.fn();
      editor.subscribe(listener);

      editor.setName("Answer every question");

      expect(editor.getState().flowDefinition).toStrictEqual({
        ...flowDefinition,
        name: "Answer every question",
      });
      expect(listener).toHaveBeenCalledExactlyOnceWith({ edited: true });
    });

    it("leaves the state as it was when given the name the flow has", () => {
      const editor = loadFlow();
      const loaded = editor.getState();
      const listener = vi.fn();
      editor.subscribe(listener);

      editor.setName("Answers");

      expect(editor.getState()).toBe(loaded);
      expect(listener).not.toHaveBeenCalled();
    });
  });

  describe("adding a flow input", () => {
    it("adds an input after the others, unused until a step takes its value from it", () => {
      const editor = loadFlow();
      const deadline: FlowDefinition["inputs"][number] = {
        name: "deadline",
        payloadKind: "Date",
        array: false,
        required: true,
        label: "Deadline",
      };

      editor.addFlowInput(deadline);

      expect(editor.getState().flowDefinition.inputs).toStrictEqual([
        ...flowDefinition.inputs,
        deadline,
      ]);
      expect(editor.getState().flowProblems).toMatchObject([
        { code: "unusedFlowInput", path: ["inputs", 2] },
      ]);

      editor.setInputSource("second", "context", {
        kind: "flow-input",
        inputName: "deadline",
      });

      expect(editor.getState().flowProblems).toEqual([]);
    });

    it("lists a name that's already taken as a problem rather than refusing it", () => {
      const editor = loadFlow();

      editor.addFlowInput({
        name: "question",
        payloadKind: "Number",
        array: false,
        required: false,
      });

      expect(editor.getState().flowDefinition.inputs).toHaveLength(3);
      expect(editor.getState().flowProblems).toMatchObject([
        { code: "duplicateInputName", path: ["inputs", 2, "name"] },
      ]);
    });
  });

  describe("flow outputs", () => {
    it("names a flow output after its output, numbering the name while a flow output has it", () => {
      const editor = loadFlow();
      const third = editor.addStep("answerQuestion", { after: "second" });

      editor.markFlowOutput("first", "explanation");
      editor.markFlowOutput("second", "explanation");
      editor.markFlowOutput(third, "explanation");

      expect(editor.getState().flowDefinition.outputs).toStrictEqual([
        ...flowDefinition.outputs,
        { name: "explanation", stepId: "first", outputName: "explanation" },
        { name: "explanation 2", stepId: "second", outputName: "explanation" },
        { name: "explanation 3", stepId: third, outputName: "explanation" },
      ]);
      expect(editor.getState().flowProblems).toEqual([]);

      editor.unmarkFlowOutput("first", "explanation");
      editor.markFlowOutput("first", "explanation");

      expect(
        editor.getState().flowDefinition.outputs.map(({ name }) => name),
      ).toEqual([
        "explanations",
        "explanation 2",
        "explanation 3",
        "explanation",
      ]);
    });

    it("marks an output once, and unmarks only that step's output", () => {
      const editor = loadFlow();
      const listener = vi.fn();

      editor.markFlowOutput("first", "explanation");
      editor.markFlowOutput("second", "explanation");
      editor.subscribe(listener);
      editor.markFlowOutput("second", "explanation");
      editor.unmarkFlowOutput("first", "explanation");

      expect(editor.getState().flowDefinition.outputs).toStrictEqual([
        ...flowDefinition.outputs,
        { name: "explanation 2", stepId: "second", outputName: "explanation" },
      ]);
      expect(listener).toHaveBeenCalledOnce();
    });

    it("unmarks an output whose step is gone", () => {
      const editor = createFlowEditor({
        ...structuredClone(flowDefinition),
        outputs: [{ name: "gone", stepId: "gone", outputName: "explanation" }],
      });

      editor.unmarkFlowOutput("gone", "explanation");

      expect(editor.getState().flowDefinition.outputs).toEqual([]);
      expect(editor.getState().flowProblems).toEqual([]);
    });
  });

  describe("changing a flow input", () => {
    it("renames an input by its label, keeping the name the steps that use it refer to", () => {
      const editor = loadFlow();

      editor.updateFlowInput("question", { label: "First question" });

      expect(editor.getState().flowDefinition.inputs).toStrictEqual([
        { ...flowDefinition.inputs[0], label: "First question" },
        flowDefinition.inputs[1],
      ]);
      expect(stepOf(editor, "first")).toStrictEqual(flowDefinition.steps[0]);
      expect(editor.getState().problemsByStepId.size).toBe(0);
    });

    it("changes only what's given, keeping the sources of the steps that use it and listing a type they can't take as their problem", () => {
      const editor = loadFlow();

      editor.updateFlowInput("question", { payloadKind: "Number" });

      expect(editor.getState().flowDefinition.inputs).toStrictEqual([
        { ...flowDefinition.inputs[0], payloadKind: "Number" },
        flowDefinition.inputs[1],
      ]);
      expect(stepOf(editor, "first")).toStrictEqual(flowDefinition.steps[0]);
      expect(problemCodesOf(editor, "first")).toEqual([
        "incompatibleConnection",
      ]);
    });
  });

  describe("removing a flow input", () => {
    it("keeps the sources of the steps that used it, and lists them as problems of those steps", () => {
      const editor = loadFlow();

      editor.removeFlowInput("question");

      expect(editor.getState().flowDefinition.inputs).toStrictEqual([
        flowDefinition.inputs[1],
      ]);
      expect(stepOf(editor, "first")).toStrictEqual(flowDefinition.steps[0]);
      expect(problemCodesOf(editor, "first")).toEqual(["unknownFlowInput"]);
      expect(editor.getState().problemsByStepId.size).toBe(1);
    });
  });

  describe("connections", () => {
    it("adds a connection once", () => {
      const editor = loadFlow();

      editor.addConnection({ from: "first", to: "each" });
      editor.addConnection({ from: "first", to: "each" });

      expect(stepOf(editor, "each")?.runAfter).toEqual([
        { stepId: "second" },
        { stepId: "first" },
      ]);
    });

    it("removes a connection, leaving no runAfter when it was the last one", () => {
      const editor = loadFlow();

      editor.removeConnection({ from: "first", to: "second" });

      expect(stepOf(editor, "second")).not.toHaveProperty("runAfter");
    });

    it("removes every connection to and from a step, at any depth", () => {
      const editor = loadFlow();

      editor.addConnection({ from: "second", to: "first" });
      editor.disconnectStep("first");

      const [first, second, each] = editor.getState().flowDefinition.steps;

      expect(first).not.toHaveProperty("runAfter");
      expect(second).not.toHaveProperty("runAfter");
      expect(each?.runAfter).toEqual([{ stepId: "second" }]);
      expect(each?.kind === "for-each" && each.steps[0]).not.toHaveProperty(
        "runAfter",
      );
    });
  });

  describe("paths", () => {
    /** `first` → If `check`, whose Yes leads to `yes`. */
    const loadWithIf = () => {
      const editor = loadFlow();
      const check = editor.addStep("if", { after: "first" });
      const yes = editor.addStep("answerQuestion", {
        after: check,
        outputName: "true",
      });

      return { editor, check, yes };
    };

    it("removes a connection only on the path named, and puts a step on one path at most", () => {
      const { editor, check, yes } = loadWithIf();

      editor.removeConnection({ from: check, to: yes });
      editor.removeConnection({ from: check, to: yes, outputName: "false" });
      editor.addConnection({ from: check, to: yes, outputName: "false" });

      expect(stepOf(editor, yes)?.runAfter).toEqual([
        { stepId: check, outputName: "true" },
      ]);
    });

    it("sets the one step a path leads to, moving a step from the step's other path, and ends a path", () => {
      const { editor, check, yes } = loadWithIf();

      editor.setPathTarget(check, "false", "second");
      expect(stepOf(editor, "second")?.runAfter).toEqual([
        { stepId: "first" },
        { stepId: check, outputName: "false" },
      ]);
      expect(stepOf(editor, yes)?.runAfter).toEqual([
        { stepId: check, outputName: "true" },
      ]);

      editor.setPathTarget(check, "true", "second");
      expect(stepOf(editor, "second")?.runAfter).toEqual([
        { stepId: "first" },
        { stepId: check, outputName: "true" },
      ]);
      expect(stepOf(editor, yes)).not.toHaveProperty("runAfter");

      editor.setPathTarget(check, "true", null);
      expect(stepOf(editor, "second")?.runAfter).toEqual([{ stepId: "first" }]);
    });

    it("inserts a step into a path, which then leads to the new step", () => {
      const { editor, check, yes } = loadWithIf();

      const added = editor.addStep("answerQuestion", {
        into: { from: check, to: yes, outputName: "true" },
      });

      expect(stepOf(editor, added)?.runAfter).toEqual([
        { stepId: check, outputName: "true" },
      ]);
      expect(stepOf(editor, yes)?.runAfter).toEqual([{ stepId: added }]);
    });

    it("lists a path the step doesn't have as a problem of the step following it", () => {
      const { editor, check, yes } = loadWithIf();

      editor.removeConnection({ from: check, to: yes, outputName: "true" });
      editor.addConnection({ from: check, to: yes, outputName: "maybe" });

      expect(problemCodesOf(editor, yes)).toContain("unknownStepOutput");
    });
  });

  describe("for-each steps", () => {
    const innerStepIdsOf = (editor: FlowEditor, stepId: string) => {
      const step = stepOf(editor, stepId);

      return step?.kind === "for-each"
        ? step.steps.map((inner) => inner.stepId)
        : undefined;
    };

    it("builds one from nothing, listing what it's missing until its list, a step inside using its item, and what it collects are set", () => {
      const editor = createFlowEditor({
        name: "Emails",
        description: "",
        inputs: [
          {
            name: "companies",
            payloadKind: "EntityId",
            array: true,
            required: true,
          },
        ],
        steps: [],
        outputs: [],
      });

      const each = editor.addForEach({ position: { x: 0, y: 0 } });

      expect(problemCodesOf(editor, each)).toEqual([
        "missingOver",
        "missingCollect",
      ]);

      editor.setForEachList(each, {
        kind: "flow-input",
        inputName: "companies",
      });
      const draft = editor.addStep("draftMessage", {
        position: { x: 16, y: 40 },
        inside: each,
      });
      /* After a step inside, a step goes inside too. */
      const extra = editor.addStep("answerQuestion", { after: draft });

      expect(innerStepIdsOf(editor, each)).toEqual([draft, extra]);

      editor.removeStep(extra);
      editor.setInputSource(draft, "instructions", {
        kind: "constant",
        payload: { kind: "Text", value: "Introduce us" },
      });
      editor.setInputSource(draft, "entities", { kind: "item", wrap: true });

      expect(problemCodesOf(editor, each)).toEqual(["missingCollect"]);

      editor.setForEachCollect(each, { stepId: draft, outputName: "body" });
      editor.markFlowOutput(each, "collectedBody");

      expect(stepOf(editor, each)).toStrictEqual({
        kind: "for-each",
        stepId: "forEach",
        description: "",
        position: { x: 0, y: 0 },
        over: { kind: "flow-input", inputName: "companies" },
        steps: [
          {
            kind: "action",
            stepId: "draftMessage",
            actionDefinitionId: "draftMessage",
            description: "",
            position: { x: 16, y: 40 },
            inputs: {
              instructions: {
                kind: "constant",
                payload: { kind: "Text", value: "Introduce us" },
              },
              entities: { kind: "item", wrap: true },
            },
          },
        ],
        collect: {
          stepId: "draftMessage",
          outputName: "body",
          as: "collectedBody",
        },
      });
      expect(editor.getState().problemsByStepId).toEqual(new Map());
      expect(editor.getState().flowProblems).toEqual([]);
    });

    it("points what read its output to the output it collects instead, keeping the flow output's name and how each reads it", () => {
      const editor = loadFlow();
      const filter = editor.addStep("filterList", {
        after: "each",
        outputName: "explanations",
      });
      editor.setInputSource(filter, "items", {
        kind: "step-output",
        stepId: "each",
        outputName: "explanations",
        whenMissing: "skip",
      });

      /* One of an entity's properties reads the output too, beside one that doesn't. */
      const bioUrl = "https://example.com/types/property-type/bio/";
      const nameUrl = "https://example.com/types/property-type/name/";
      const dataTypeId = "https://example.com/types/data-type/text/v/1";
      const create = editor.addStep("createEntity", { after: "each" });
      editor.setInputSource(create, "properties", {
        kind: "properties",
        values: [
          {
            propertyBaseUrl: bioUrl,
            dataTypeId,
            from: {
              kind: "step-output",
              stepId: "each",
              outputName: "explanations",
              access: "consume",
            },
          },
          {
            propertyBaseUrl: nameUrl,
            dataTypeId,
            from: explanationOf("first"),
          },
        ],
      });

      editor.setForEachCollect("each", {
        stepId: "answer",
        outputName: "confidence",
      });

      expect(stepOf(editor, "each")).toMatchObject({
        collect: {
          stepId: "answer",
          outputName: "confidence",
          as: "collectedConfidence",
        },
      });
      expect(stepOf(editor, create)).toMatchObject({
        inputs: {
          properties: {
            kind: "properties",
            values: [
              {
                propertyBaseUrl: bioUrl,
                dataTypeId,
                from: {
                  kind: "step-output",
                  stepId: "each",
                  outputName: "collectedConfidence",
                  access: "consume",
                },
              },
              {
                propertyBaseUrl: nameUrl,
                dataTypeId,
                from: explanationOf("first"),
              },
            ],
          },
        },
      });
      expect(stepOf(editor, filter)).toMatchObject({
        runAfter: [{ stepId: "each", outputName: "collectedConfidence" }],
        inputs: {
          items: {
            kind: "step-output",
            stepId: "each",
            outputName: "collectedConfidence",
            whenMissing: "skip",
          },
        },
      });
      expect(editor.getState().flowDefinition.outputs).toStrictEqual([
        {
          name: "explanations",
          stepId: "each",
          outputName: "collectedConfidence",
        },
      ]);
    });

    it("leaves what read its output as problems while it collects nothing, until it collects an output again", () => {
      const editor = loadFlow();

      editor.setForEachCollect("each", null);

      expect(stepOf(editor, "each")).not.toHaveProperty("collect");
      expect(problemCodesOf(editor, "each")).toEqual(["missingCollect"]);
      expect(editor.getState().flowProblems).toMatchObject([
        { code: "unknownStepOutput", path: ["outputs", 0] },
      ]);

      editor.setForEachCollect("each", {
        stepId: "answer",
        outputName: "explanation",
      });

      expect(editor.getState().flowDefinition.outputs).toStrictEqual([
        {
          name: "explanations",
          stepId: "each",
          outputName: "collectedExplanation",
        },
      ]);
      expect(editor.getState().problemsByStepId).toEqual(new Map());
      expect(editor.getState().flowProblems).toEqual([]);
    });

    it("collects nothing once the step it collects from is removed, leaving what read its output as problems", () => {
      const editor = loadFlow();

      editor.removeStep("answer");

      expect(innerStepIdsOf(editor, "each")).toEqual(["answerQuestion"]);
      expect(stepOf(editor, "each")).not.toHaveProperty("collect");
      expect(problemCodesOf(editor, "each")).toEqual(["missingCollect"]);
      expect(editor.getState().flowProblems).toMatchObject([
        { code: "unknownStepOutput" },
      ]);
    });

    it("edits the steps inside it as it does top-level steps, keeping them inside", () => {
      const editor = loadFlow();

      editor.addConnection({ from: "answer", to: "answerQuestion" });
      const inserted = editor.addStep("answerQuestion", {
        into: { from: "answer", to: "answerQuestion" },
      });
      editor.moveStep(inserted, { x: 240, y: 40 });
      editor.setStepDescription(inserted, "Check the answer");
      editor.setInputSource(inserted, "question", { kind: "item" });

      expect(
        editor.getState().flowDefinition.steps.map(({ stepId }) => stepId),
      ).toEqual(["first", "second", "each"]);
      expect(innerStepIdsOf(editor, "each")).toEqual([
        "answer",
        "answerQuestion",
        inserted,
      ]);
      expect(stepOf(editor, "each")).toMatchObject({
        steps: [
          {},
          { runAfter: [{ stepId: inserted }] },
          {
            description: "Check the answer",
            position: { x: 240, y: 40 },
            inputs: { question: { kind: "item" } },
            runAfter: [{ stepId: "answer" }],
          },
        ],
      });
      expect(editor.getState().problemsByStepId).toEqual(new Map());
    });
  });

  it("disconnects a for-each step from the steps inside it too", () => {
    const definition = structuredClone(flowDefinition);
    const [, , each] = definition.steps;

    if (each?.kind !== "for-each" || !each.steps[0]) {
      throw new Error("The for-each step has changed");
    }

    each.steps[0].runAfter = [{ stepId: "first" }, { stepId: "each" }];
    const editor = createFlowEditor(definition);

    editor.disconnectStep("each");

    expect(stepOf(editor, "each")).toMatchObject({
      steps: [{ stepId: "answer", runAfter: [{ stepId: "first" }] }, {}],
    });
    expect(stepOf(editor, "each")).not.toHaveProperty("runAfter");
  });

  it("rejects edits naming a step, a connection or a flow input that doesn't exist, a for-each step's inputs, or a flow output inside a for-each step", () => {
    const editor = loadFlow();

    expect(() => editor.moveStep("missing", { x: 0, y: 0 })).toThrow(
      'The flow has no step "missing"',
    );
    expect(() =>
      editor.addStep("webSearch", { into: { from: "second", to: "first" } }),
    ).toThrow('Step "first" doesn\'t run after step "second"');
    expect(() =>
      editor.addStep("webSearch", {
        position: { x: 0, y: 0 },
        inside: "first",
      }),
    ).toThrow('Step "first" isn\'t a for-each step');
    expect(() =>
      editor.setInputSource("each", "over", explanationOf("first")),
    ).toThrow('Step "each" is a for-each step: set its list instead');
    expect(() => editor.setTypeArgument("each", "T", "Text")).toThrow(
      'Step "each" is a for-each step, with no type parameters',
    );
    expect(() => editor.setForEachList("first", null)).toThrow(
      'Step "first" isn\'t a for-each step',
    );
    expect(() => editor.markFlowOutput("answer", "explanation")).toThrow(
      'Step "answer" is inside a for-each step, so its outputs can\'t be flow outputs',
    );
    expect(() =>
      editor.updateFlowInput("Question", { label: "Question" }),
    ).toThrow('The flow has no input "Question"');
    expect(() => editor.removeFlowInput("deadline")).toThrow(
      'The flow has no input "deadline"',
    );
    expect(editor.getState().flowDefinition).toStrictEqual(flowDefinition);
  });

  it("tells subscribers about each edit until they unsubscribe", () => {
    const editor = loadFlow();
    const listener = vi.fn();

    const unsubscribe = editor.subscribe(listener);
    editor.moveStep("first", { x: 1, y: 1 });
    unsubscribe();
    editor.moveStep("first", { x: 2, y: 2 });

    expect(listener).toHaveBeenCalledOnce();
    expect(listener).toHaveBeenCalledWith({ edited: true });
  });

  it("places steps without it being an edit, keeping the positions for the next edit", () => {
    const editor = loadFlow();
    const listener = vi.fn();
    editor.subscribe(listener);

    editor.placeSteps(new Map([["each", { x: 600, y: 0 }]]));

    expect(stepOf(editor, "each")).toStrictEqual({
      ...flowDefinition.steps[2],
      position: { x: 600, y: 0 },
    });
    expect(listener).toHaveBeenCalledExactlyOnceWith({ edited: false });

    editor.moveStep("first", { x: 10, y: 10 });

    expect(listener).toHaveBeenLastCalledWith({ edited: true });
    expect(stepOf(editor, "each")).toHaveProperty("position", {
      x: 600,
      y: 0,
    });
  });

  it("rejects placing a step that doesn't exist, leaving every step where it was", () => {
    const editor = loadFlow();
    const loaded = editor.getState();

    expect(() =>
      editor.placeSteps(
        new Map([
          ["first", { x: 10, y: 10 }],
          ["missing", { x: 0, y: 0 }],
        ]),
      ),
    ).toThrow('The flow has no step "missing"');
    expect(editor.getState()).toBe(loaded);
  });
});
