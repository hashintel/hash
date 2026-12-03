import {
  generateArcId,
  getArcEndpointKey,
  placeArcEndpoint,
  type ArcEndpoint,
  type EntityIdKind,
  type PetrinautAiCommandToolInput,
  type PetrinautAiCommandToolName,
  type PetrinautAiMutationToolInput,
  type PetrinautAiMutationToolName,
  type SDCPN,
  type SelectionItem,
} from "@hashintel/petrinaut-core";
import { describeRefusal } from "@hashintel/petrinaut/ui/plugin";

import type {
  EditRefusal,
  PetrinautRevealTarget,
} from "@hashintel/petrinaut/ui/plugin";

export type AiToolSummary = {
  title: string;
  detail?: string;
  items?: string[];
  target?: AiToolTarget;
  /**
   * External URL the tool row links to (opens in a new tab). Set for
   * read-only tools that surface a user-guide page so the user can open the
   * page they saw the assistant consult.
   */
  href?: string;
};

export type AiToolBlockedOutput = {
  applied: false;
  blocked: EditRefusal["kind"];
  reason: string;
};

/** The model-facing output for an edit the plugin API refused. */
export const toBlockedOutput = (refusal: EditRefusal): AiToolBlockedOutput => ({
  applied: false,
  blocked: refusal.kind,
  reason: describeRefusal(refusal),
});

export type AiToolDeclinedOutput = {
  applied: false;
  reason: string;
};

export type AiToolOutput =
  | (AiToolSummary & { applied: true })
  | AiToolBlockedOutput
  | AiToolDeclinedOutput;

export type AiToolTarget = PetrinautRevealTarget;

/**
 * Whether a summary names the requested action ("Remove scenario …") or its
 * confirmed result ("Removed scenario …"). Only a successful result may
 * claim the change happened.
 */
export type AiToolSummaryWording = "action" | "result";

export type AiToolSummaryContext = {
  definition?: SDCPN;
  /** Defaults to `"result"`, the wording of an applied mutation's output. */
  wording?: AiToolSummaryWording;
};

export const toPetrinautAiToolOutput = (
  summary: AiToolSummary,
): AiToolOutput => ({
  ...summary,
  applied: true,
});

export type AiToolAppliedSummary = AiToolSummary & { applied: true };

const prettifyToolName = (toolName: string): string =>
  toolName
    .replace(/([A-Z])/g, " $1")
    .replace(/^./, (char) => char.toUpperCase());

const getName = (value: unknown): string | undefined => {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const maybeName = (value as { name?: unknown }).name;
  return typeof maybeName === "string" ? maybeName : undefined;
};

/** The parameters of one net. An ID names a parameter within its net only. */
type ParameterNet = Pick<SDCPN, "parameters"> | undefined;

/** The net a call edits: the component it targets, or the root net. */
const targetNetOf = (
  definition: SDCPN | undefined,
  targetComponentId: string | null | undefined,
): ParameterNet =>
  targetComponentId == null
    ? definition
    : definition?.components?.find(({ id }) => id === targetComponentId);

/** The name a parameter carries beside its ID: a label, which code never reads. */
const parameterName = (
  net: ParameterNet,
  parameterId: string,
): string | undefined =>
  net?.parameters.find((parameter) => parameter.id === parameterId)?.name;

/** What a summary calls a parameter: its name, or its ID where the net is not at hand. */
const parameterLabel = (net: ParameterNet, parameterId: string): string =>
  parameterName(net, parameterId) ?? parameterId;

/** A selected element as the user reads it: its kind, then its ID, or the name of a parameter. */
export const itemLabel = (net: ParameterNet, item: SelectionItem): string => {
  const typeLabel =
    item.type === "differentialEquation" ? "equation" : item.type;
  const name =
    item.type === "parameter" ? parameterLabel(net, item.id) : item.id;
  return `${typeLabel}: ${name}`;
};

/** The name a parameter had, where an update gives it another. */
const previousNameDetail = (
  previousName: string | undefined,
  update: unknown,
): string | undefined => {
  const updatedName = getName(update);
  return updatedName && previousName && updatedName !== previousName
    ? `Previous name: ${previousName}`
    : undefined;
};

/** What a summary calls each kind of entity whose ID `renameEntity` changes. */
const renamedKindLabels: Record<EntityIdKind, string> = {
  place: "place",
  transition: "transition",
  componentInstance: "component instance",
  fusion: "fusion",
  type: "type",
  differentialEquation: "equation",
  component: "component",
  parameter: "parameter",
  metric: "metric",
  constraint: "constraint",
  scenario: "scenario",
  typeElement: "type element",
  scenarioParameter: "scenario parameter",
};

const normalizeArcToolEndpoint = (input: {
  placeId?: string;
  endpoint?: ArcEndpoint;
}): ArcEndpoint => input.endpoint ?? placeArcEndpoint(input.placeId ?? "");

/** The place end of an arc as a summary names it: the place's ID, or the instance's and its port's. */
const endpointName = (input: {
  placeId?: string;
  endpoint?: ArcEndpoint;
}): string => {
  const endpoint = normalizeArcToolEndpoint(input);
  return endpoint.kind === "place"
    ? endpoint.placeId
    : `${endpoint.componentInstanceId}.${endpoint.portPlaceId}`;
};

const arcEndpointDetail = (input: {
  placeId?: string;
  endpoint?: ArcEndpoint;
  transitionId: string;
}): string => `${endpointName(input)} <-> ${input.transitionId}`;

const addArcTitle = (
  added: string,
  input: {
    arcDirection: "input" | "output";
    type?: "standard" | "read" | "inhibitor";
  },
): string => {
  if (
    input.arcDirection === "input" &&
    input.type !== undefined &&
    input.type !== "standard"
  ) {
    return `${added} ${input.type} input arc`;
  }

  return `${added} ${input.arcDirection} arc`;
};

const arcTarget = (input: {
  arcDirection: "input" | "output";
  placeId?: string;
  endpoint?: ArcEndpoint;
  transitionId: string;
}): SelectionItem => ({
  type: "arc",
  id:
    input.arcDirection === "input"
      ? generateArcId({
          inputId: getArcEndpointKey(normalizeArcToolEndpoint(input)),
          outputId: input.transitionId,
        })
      : generateArcId({
          inputId: input.transitionId,
          outputId: getArcEndpointKey(normalizeArcToolEndpoint(input)),
        }),
});

const selectionTarget = (item: SelectionItem): AiToolTarget => ({
  kind: "selection",
  item,
});

/**
 * Where a renamed entity is shown, under the ID it has at the time: the
 * element itself, the token type of an attribute, or the scenario of a
 * scenario parameter. A component has no place of its own to show.
 */
const renamedTarget = (
  { kind, ownerId }: { kind: EntityIdKind; ownerId?: string },
  id: string,
): AiToolTarget | undefined => {
  switch (kind) {
    case "typeElement":
      return ownerId === undefined
        ? undefined
        : selectionTarget({ type: "type", id: ownerId });
    case "scenarioParameter":
      return ownerId === undefined
        ? undefined
        : { kind: "simulateView", mode: "scenarios", itemId: ownerId };
    case "scenario":
      return { kind: "simulateView", mode: "scenarios", itemId: id };
    case "metric":
      return { kind: "simulateView", mode: "metrics", itemId: id };
    case "component":
      return undefined;
    default:
      return selectionTarget({ type: kind, id });
  }
};

export type AiToolCall =
  | {
      [Name in PetrinautAiMutationToolName]: {
        toolName: Name;
        input: PetrinautAiMutationToolInput<Name>;
      };
    }[PetrinautAiMutationToolName]
  | {
      [Name in PetrinautAiCommandToolName]: {
        toolName: Name;
        input: PetrinautAiCommandToolInput<Name>;
      };
    }[PetrinautAiCommandToolName];

export type AiToolApplyAutoLayoutSummaryContext = {
  commitCount: number;
};

export const summarizeApplyAutoLayout = (
  context: AiToolApplyAutoLayoutSummaryContext,
): AiToolSummary => {
  const { commitCount } = context;
  return {
    title:
      commitCount === 0
        ? "Auto-layout had no effect"
        : `Auto-laid out ${commitCount} node${commitCount === 1 ? "" : "s"}`,
  };
};

export const summarizePetrinautAiToolCall = (
  call: AiToolCall,
  context: AiToolSummaryContext = {},
): AiToolSummary => {
  const { definition, wording = "result" } = context;
  const { input, toolName } = call;
  const asAction = wording === "action";
  const added = asAction ? "Add" : "Added";
  const updated = asAction ? "Update" : "Updated";
  const moved = asAction ? "Move" : "Moved";
  const removed = asAction ? "Remove" : "Removed";
  const deleted = asAction ? "Delete" : "Deleted";
  const renamed = asAction ? "Rename" : "Renamed";

  switch (toolName) {
    case "addPlace":
      return {
        title: `${added} place ${input.id}`,
        target: selectionTarget({ type: "place", id: input.id }),
      };
    case "updatePlace":
      return {
        title: `${updated} place ${input.placeId}`,
        target: selectionTarget({ type: "place", id: input.placeId }),
      };
    case "updatePlacePosition":
      return {
        title: `${moved} place ${input.placeId}`,
        target: selectionTarget({ type: "place", id: input.placeId }),
      };
    case "removePlace":
      return { title: `${removed} place ${input.placeId}` };
    case "addTransition":
      return {
        title: `${added} transition ${input.id}`,
        target: selectionTarget({ type: "transition", id: input.id }),
      };
    case "updateTransition":
      return {
        title: `${updated} transition ${input.transitionId}`,
        target: selectionTarget({ type: "transition", id: input.transitionId }),
      };
    case "updateTransitionPosition":
      return {
        title: `${moved} transition ${input.transitionId}`,
        target: selectionTarget({ type: "transition", id: input.transitionId }),
      };
    case "removeTransition":
      return { title: `${removed} transition ${input.transitionId}` };
    case "addArc":
      return {
        title: addArcTitle(added, input),
        detail: arcEndpointDetail(input),
        target: selectionTarget(arcTarget(input)),
      };
    case "removeArc":
      return {
        title: `${removed} ${input.arcDirection} arc`,
        detail: arcEndpointDetail(input),
      };
    case "updateArcWeight":
      return {
        title: `${updated} arc weight`,
        detail: `${arcEndpointDetail(input)}: ${input.weight}`,
        target: selectionTarget(arcTarget(input)),
      };
    case "updateArcType":
      return {
        title: `${updated} input arc type`,
        detail: `${arcEndpointDetail(input)}: ${input.type}`,
        target: selectionTarget(arcTarget({ ...input, arcDirection: "input" })),
      };
    case "updateArcPlace":
      return {
        title: `${updated} arc endpoint`,
        detail: `${endpointName({
          placeId: input.oldPlaceId,
          endpoint: input.oldEndpoint,
        })} -> ${endpointName({
          placeId: input.newPlaceId,
          endpoint: input.newEndpoint,
        })}`,
      };
    case "addType":
      return {
        title: `${added} type ${input.id}`,
        target: selectionTarget({ type: "type", id: input.id }),
      };
    case "updateType":
      return {
        title: `${updated} type ${input.typeId}`,
        target: selectionTarget({ type: "type", id: input.typeId }),
      };
    case "removeType":
      return { title: `${removed} type ${input.typeId}` };
    case "addTypeElement":
      return {
        title: `${added} type element ${input.element.id}`,
        detail: input.typeId,
        target: selectionTarget({ type: "type", id: input.typeId }),
      };
    case "updateTypeElement":
      return {
        title: `${updated} type element ${input.elementId}`,
        detail: input.typeId,
        target: selectionTarget({ type: "type", id: input.typeId }),
      };
    case "removeTypeElement":
      return {
        title: `${removed} type element ${input.elementId}`,
        detail: input.typeId,
        target: selectionTarget({ type: "type", id: input.typeId }),
      };
    case "moveTypeElement":
      return {
        title: `${moved} type element ${input.elementId}`,
        detail: input.typeId,
        target: selectionTarget({ type: "type", id: input.typeId }),
      };
    case "addDifferentialEquation":
      return {
        title: `${added} equation ${input.id}`,
        target: selectionTarget({ type: "differentialEquation", id: input.id }),
      };
    case "updateDifferentialEquation":
      return {
        title: `${updated} equation ${input.equationId}`,
        target: selectionTarget({
          type: "differentialEquation",
          id: input.equationId,
        }),
      };
    case "removeDifferentialEquation":
      return { title: `${removed} equation ${input.equationId}` };
    case "addParameter":
      return {
        title: `${added} parameter ${input.name}`,
        target: selectionTarget({ type: "parameter", id: input.id }),
      };
    case "updateParameter": {
      const net = targetNetOf(definition, input.targetComponentId);
      return {
        title: `${updated} parameter ${
          getName(input.update) ?? parameterLabel(net, input.parameterId)
        }`,
        detail: previousNameDetail(
          parameterName(net, input.parameterId),
          input.update,
        ),
        target: selectionTarget({ type: "parameter", id: input.parameterId }),
      };
    }
    case "removeParameter":
      return {
        title: `${removed} parameter ${parameterLabel(
          targetNetOf(definition, input.targetComponentId),
          input.parameterId,
        )}`,
      };
    case "addScenario":
      return {
        title: `${added} scenario ${input.id}`,
        target: { kind: "simulateView", mode: "scenarios", itemId: input.id },
      };
    case "updateScenario":
      return {
        title: `${updated} scenario ${input.scenarioId}`,
        target: {
          kind: "simulateView",
          mode: "scenarios",
          itemId: input.scenarioId,
        },
      };
    case "removeScenario":
      return { title: `${removed} scenario ${input.scenarioId}` };
    case "addMetric":
      return {
        title: `${added} metric ${input.id}`,
        target: { kind: "simulateView", mode: "metrics", itemId: input.id },
      };
    case "updateMetric":
      return {
        title: `${updated} metric ${input.metricId}`,
        target: {
          kind: "simulateView",
          mode: "metrics",
          itemId: input.metricId,
        },
      };
    case "removeMetric":
      return { title: `${removed} metric ${input.metricId}` };
    case "renameEntity":
      return {
        title: `${renamed} ${renamedKindLabels[input.kind]} ${input.id} to ${input.to}`,
        target: renamedTarget(input, asAction ? input.id : input.to),
      };
    case "deleteItemsByIds": {
      const net = targetNetOf(definition, input.targetComponentId);
      return {
        title: `${deleted} ${input.items.length} item${
          input.items.length === 1 ? "" : "s"
        }`,
        items: input.items.map((item) => itemLabel(net, item)),
      };
    }
    case "commitNodePositions":
      return {
        title: `${moved} ${input.commits.length} node${
          input.commits.length === 1 ? "" : "s"
        }`,
      };
    case "applyAutoLayout":
      return {
        title: input.askUserFirst
          ? asAction
            ? "Request auto-layout"
            : "Requested auto-layout (awaiting user confirmation)"
          : asAction
            ? "Auto-lay out the net"
            : "Auto-laid out the net",
      };
    default:
      return { title: prettifyToolName(toolName) };
  }
};
