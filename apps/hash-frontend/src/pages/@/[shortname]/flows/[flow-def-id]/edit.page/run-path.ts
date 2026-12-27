import {
  ENTITY_ID_DELIMITER,
  entityIdFromComponents,
  extractEntityUuidFromEntityId,
  extractWebIdFromEntityId,
  isEntityId,
} from "@blockprotocol/type-system";
import { generateFlowEditorPath } from "@local/hash-isomorphic-utils/flows/frontend-paths";

import type { EntityId, EntityUuid } from "@blockprotocol/type-system";

/**
 * The editor's path showing one of the flow's runs, in its Logs view. The `run` parameter is the uuid of the run's
 * entity when the run is in the flow's web, as runs started from the editor are, and its whole entity id otherwise.
 * A `step` parameter selects one of its steps, e.g. one waiting on a person.
 */
export const generateRunViewPath = ({
  shortname,
  flowDefinitionEntityId,
  flowRunEntityId,
  stepId,
}: {
  /** The shortname of the web the flow is in. */
  shortname: string;
  flowDefinitionEntityId: EntityId;
  flowRunEntityId: EntityId;
  /** The id of the step to select, in the flow's definition. */
  stepId?: string;
}) => {
  const runParam =
    extractWebIdFromEntityId(flowRunEntityId) ===
    extractWebIdFromEntityId(flowDefinitionEntityId)
      ? extractEntityUuidFromEntityId(flowRunEntityId)
      : flowRunEntityId;

  const path = `${generateFlowEditorPath({ shortname, flowDefinitionEntityId })}?view=logs&run=${encodeURIComponent(runParam)}`;

  return stepId ? `${path}&step=${encodeURIComponent(stepId)}` : path;
};

/** The run a `run` parameter of {@link generateRunViewPath} names, or `null` if it doesn't name one. */
export const parseRunParam = (
  runParam: string | string[] | undefined,
  flowDefinitionEntityId: EntityId,
): EntityId | null => {
  if (typeof runParam !== "string") {
    return null;
  }

  const flowRunEntityId = runParam.includes(ENTITY_ID_DELIMITER)
    ? runParam
    : entityIdFromComponents(
        extractWebIdFromEntityId(flowDefinitionEntityId),
        runParam as EntityUuid,
      );

  return isEntityId(flowRunEntityId) ? flowRunEntityId : null;
};

/** Whether the editor or a run shows the flow as its steps, or as the Petri net it compiles to. */
export type FlowShape = "flow" | "net";

/** An editor path showing the flow in a shape: with an `as=net` parameter for the net, and as it is for the steps. */
export const withAsParam = (path: string, shape: FlowShape) =>
  shape === "net" ? `${path}${path.includes("?") ? "&" : "?"}as=net` : path;

/** The shape an `as` parameter of {@link withAsParam} names: the net for `net`, and the steps for anything else. */
export const parseAsParam = (
  asParam: string | string[] | undefined,
): FlowShape => (asParam === "net" ? "net" : "flow");
