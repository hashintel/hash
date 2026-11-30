import { findStep, getStepName } from "../shared/find-step";

import type {
  FlowEditorState,
  RemovedStep,
} from "@local/hash-isomorphic-utils/flows/flow-editor";

/** A delete the toast offers to undo: the steps it removed, in the order they were removed. */
export type DeletedSteps = {
  /** New for each delete, so a later delete shows a new toast. */
  key: number;
  removals: RemovedStep[];
  message: string;
  /** Whether it was undone, so it isn't undone twice while its toast leaves. */
  undone: boolean;
};

/**
 * "Step deleted", and the steps the delete left with something to fix, such as an input reading the deleted step:
 * "Step deleted. Send review email has 1 to fix". Each step with a problem it didn't have before is named, and counted
 * with every problem it now has, as its "N to fix" elsewhere.
 */
export const getDeletedMessage = (
  deletedCount: number,
  before: FlowEditorState,
  after: FlowEditorState,
) => {
  const deleted =
    deletedCount === 1 ? "Step deleted" : `${deletedCount} steps deleted`;
  /* By what each problem says rather than where: the paths of the steps after a deleted one shift. */
  const describe = ({ code, message }: { code: string; message: string }) =>
    `${code}: ${message}`;
  const toFix = [...after.problemsByStepId].filter(([stepId, problems]) => {
    const had = new Set(before.problemsByStepId.get(stepId)?.map(describe));

    return problems.some((problem) => !had.has(describe(problem)));
  });

  if (toFix.length === 0) {
    return deleted;
  }

  const names = toFix.map(([stepId]) => {
    const found = findStep(after.flowDefinition.steps, stepId);

    return found ? getStepName(found.step) : stepId;
  });
  const problemCount = toFix.reduce(
    (count, [, problems]) => count + problems.length,
    0,
  );
  const [first, second] = names;

  if (names.length === 1) {
    return `${deleted}. ${first} has ${problemCount} to fix`;
  }

  const named =
    names.length === 2
      ? `${first} and ${second}`
      : `${first}, ${second} and ${names.length - 2} more`;

  return `${deleted}. ${named} have ${problemCount} to fix`;
};

export const getDeletedToastId = (key: number) => `steps-deleted-${key}`;
