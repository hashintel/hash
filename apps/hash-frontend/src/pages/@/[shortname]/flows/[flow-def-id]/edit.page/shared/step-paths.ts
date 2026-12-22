import type { FlowEditor } from "@local/hash-isomorphic-utils/flows/flow-editor";
import type {
  FlowActionDefinitionId,
  StepDefinition,
} from "@local/hash-isomorphic-utils/flows/types";

/** A way a step can go on: the steps whose `runAfter` names the step and `outputName` follow it. */
export type StepPath = {
  outputName: string;
  name: string;
  /** Whether the name can be changed; a catch-all path, such as If's No, keeps its name. */
  renamable: boolean;
  /** When the step takes the path. */
  help: string;
  /** Whether the step's condition is set on this path: the one taken when it matches. */
  showsCondition?: boolean;
};

/** By action, in card order. */
const actionPaths: Partial<Record<string, StepPath[]>> = {
  askAPerson: [
    {
      outputName: "approved",
      name: "Approved",
      renamable: false,
      help: "When the reviewer approves",
    },
    {
      outputName: "rejected",
      name: "Rejected",
      renamable: false,
      help: "When the reviewer rejects",
    },
  ],
  if: [
    {
      outputName: "true",
      name: "Yes",
      renamable: true,
      help: "When the condition matches",
      showsCondition: true,
    },
    {
      outputName: "false",
      name: "No",
      renamable: false,
      help: "When the condition doesn't match",
    },
  ],
} satisfies Partial<Record<FlowActionDefinitionId, StepPath[]>>;

/** An action's paths, with their default names; none for an action that doesn't branch. */
export const getActionPaths = (actionDefinitionId: string): StepPath[] =>
  actionPaths[actionDefinitionId] ?? [];

/**
 * Makes `to` run after `from`, a step just added: on its first path if it has paths, such as an If's Yes, which is the
 * port the line is drawn from.
 */
export const connectFromNewStep = (
  editor: FlowEditor,
  from: { stepId: string; actionDefinitionId: string },
  to: string,
) => {
  const [firstPath] = getActionPaths(from.actionDefinitionId);

  if (firstPath) {
    editor.setPathTarget(from.stepId, firstPath.outputName, to);
  } else {
    editor.addConnection({ from: from.stepId, to });
  }
};

/** A step's paths, with the names given to them; none for a step that doesn't branch. */
export const getStepPaths = (step: StepDefinition<string>): StepPath[] =>
  step.kind === "action"
    ? getActionPaths(step.actionDefinitionId).map((path) => ({
        ...path,
        name:
          (path.renamable ? step.pathNames?.[path.outputName] : undefined) ??
          path.name,
      }))
    : [];
