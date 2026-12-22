import { describe, expect, it } from "vitest";

import { createFlowEditor } from "@local/hash-isomorphic-utils/flows/flow-editor";

import { actionStep, flowWith } from "../shared/step-fixtures";
import { getDeletedMessage } from "./deleted-steps";

import type { StepInputSource } from "@local/hash-isomorphic-utils/flows/types";

const entitiesOf = (stepId: string): StepInputSource => ({
  kind: "step-output",
  stepId,
  outputName: "entities",
});

/** The message for deleting `stepId` from a flow of these steps. */
const messageAfterDeleting = (
  stepId: string,
  steps: Parameters<typeof flowWith>[0],
) => {
  const editor = createFlowEditor(flowWith(steps));
  const before = editor.getState();

  editor.removeStep(stepId);

  return getDeletedMessage(1, before, editor.getState());
};

describe("getDeletedMessage", () => {
  it("says only that the step was deleted when no step read from it", () => {
    expect(
      messageAfterDeleting("find", [
        actionStep("find"),
        actionStep("other", { runAfter: [{ stepId: "find" }] }),
      ]),
    ).toBe("Step deleted");
  });

  /* The reader's problem is replaced, not added: its input took a value of the wrong kind, and now takes none. */
  it("names a step whose problem the delete replaced with another, by its description", () => {
    expect(
      messageAfterDeleting("find", [
        actionStep("find"),
        actionStep("again", {
          description: "Find again",
          inputs: { query: entitiesOf("find") },
        }),
      ]),
    ).toBe("Step deleted. Find again has 1 to fix");
  });

  it("names two steps together, with what both have to fix", () => {
    expect(
      messageAfterDeleting("find", [
        actionStep("find"),
        actionStep("again", {
          description: "Find again",
          inputs: { query: entitiesOf("find") },
        }),
        actionStep("more", {
          description: "Find more",
          inputs: { query: entitiesOf("find") },
        }),
      ]),
    ).toBe("Step deleted. Find again and Find more have 2 to fix");
  });
});
