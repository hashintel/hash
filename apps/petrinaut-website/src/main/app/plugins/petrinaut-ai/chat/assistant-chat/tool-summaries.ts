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
import {
  describeRefusal,
  type EditRefusal,
  type PetrinautRevealTarget,
} from "@hashintel/petrinaut/ui/plugin";

export type AiToolSummary = {
  title: string;
  detail?: string;
  items?: string[];
  target?: PetrinautRevealTarget;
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

export type AiToolDeclinedOutput = {
  applied: false;
  reason: string;
};

export type AiToolOutput =
  | (AiToolSummary & { applied: true })
  | AiToolBlockedOutput
  | AiToolDeclinedOutput;

export type AiToolSummaryContext = {
  definition?: SDCPN;
};

/** What a tool reports when the editor refused its edit. */
export const toRefusalOutput = (reason: EditRefusal): AiToolBlockedOutput => ({
  applied: false,
  blocked: reason.kind,
  reason: describeRefusal(reason),
});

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

const itemLabel = (net: ParameterNet, item: SelectionItem): string => {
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

const addArcTitle = (input: {
  arcDirection: "input" | "output";
  type?: "standard" | "read" | "inhibitor";
}): string => {
  if (
    input.arcDirection === "input" &&
    input.type !== undefined &&
    input.type !== "standard"
  ) {
    return `Added ${input.type} input arc`;
  }

  return `Added ${input.arcDirection} arc`;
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

const selectionTarget = (item: SelectionItem): PetrinautRevealTarget => ({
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
): PetrinautRevealTarget | undefined => {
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
  const { definition } = context;
  const { input, toolName } = call;

  switch (toolName) {
    case "addPlace":
      return {
        title: `Added place ${input.id}`,
        target: selectionTarget({ type: "place", id: input.id }),
      };
    case "updatePlace":
      return {
        title: `Updated place ${input.placeId}`,
        target: selectionTarget({ type: "place", id: input.placeId }),
      };
    case "updatePlacePosition":
      return {
        title: `Moved place ${input.placeId}`,
        target: selectionTarget({ type: "place", id: input.placeId }),
      };
    case "removePlace":
      return { title: `Removed place ${input.placeId}` };
    case "addTransition":
      return {
        title: `Added transition ${input.id}`,
        target: selectionTarget({ type: "transition", id: input.id }),
      };
    case "updateTransition":
      return {
        title: `Updated transition ${input.transitionId}`,
        target: selectionTarget({ type: "transition", id: input.transitionId }),
      };
    case "updateTransitionPosition":
      return {
        title: `Moved transition ${input.transitionId}`,
        target: selectionTarget({ type: "transition", id: input.transitionId }),
      };
    case "removeTransition":
      return { title: `Removed transition ${input.transitionId}` };
    case "addArc":
      return {
        title: addArcTitle(input),
        detail: arcEndpointDetail(input),
        target: selectionTarget(arcTarget(input)),
      };
    case "removeArc":
      return {
        title: `Removed ${input.arcDirection} arc`,
        detail: arcEndpointDetail(input),
      };
    case "updateArcWeight":
      return {
        title: "Updated arc weight",
        detail: `${arcEndpointDetail(input)}: ${input.weight}`,
        target: selectionTarget(arcTarget(input)),
      };
    case "updateArcType":
      return {
        title: "Updated input arc type",
        detail: `${arcEndpointDetail(input)}: ${input.type}`,
        target: selectionTarget(arcTarget({ ...input, arcDirection: "input" })),
      };
    case "updateArcPlace":
      return {
        title: "Updated arc endpoint",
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
        title: `Added type ${input.id}`,
        target: selectionTarget({ type: "type", id: input.id }),
      };
    case "updateType":
      return {
        title: `Updated type ${input.typeId}`,
        target: selectionTarget({ type: "type", id: input.typeId }),
      };
    case "removeType":
      return { title: `Removed type ${input.typeId}` };
    case "addTypeElement":
      return {
        title: `Added type element ${input.element.id}`,
        detail: input.typeId,
        target: selectionTarget({ type: "type", id: input.typeId }),
      };
    case "updateTypeElement":
      return {
        title: `Updated type element ${input.elementId}`,
        detail: input.typeId,
        target: selectionTarget({ type: "type", id: input.typeId }),
      };
    case "removeTypeElement":
      return {
        title: `Removed type element ${input.elementId}`,
        detail: input.typeId,
        target: selectionTarget({ type: "type", id: input.typeId }),
      };
    case "moveTypeElement":
      return {
        title: `Moved type element ${input.elementId}`,
        detail: input.typeId,
        target: selectionTarget({ type: "type", id: input.typeId }),
      };
    case "addDifferentialEquation":
      return {
        title: `Added equation ${input.id}`,
        target: selectionTarget({ type: "differentialEquation", id: input.id }),
      };
    case "updateDifferentialEquation":
      return {
        title: `Updated equation ${input.equationId}`,
        target: selectionTarget({
          type: "differentialEquation",
          id: input.equationId,
        }),
      };
    case "removeDifferentialEquation":
      return { title: `Removed equation ${input.equationId}` };
    case "addParameter":
      return {
        title: `Added parameter ${input.name}`,
        target: selectionTarget({ type: "parameter", id: input.id }),
      };
    case "updateParameter": {
      const net = targetNetOf(definition, input.targetComponentId);
      return {
        title: `Updated parameter ${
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
        title: `Removed parameter ${parameterLabel(
          targetNetOf(definition, input.targetComponentId),
          input.parameterId,
        )}`,
      };
    case "addScenario":
      return {
        title: `Added scenario ${input.id}`,
        target: { kind: "simulateView", mode: "scenarios", itemId: input.id },
      };
    case "updateScenario":
      return {
        title: `Updated scenario ${input.scenarioId}`,
        target: {
          kind: "simulateView",
          mode: "scenarios",
          itemId: input.scenarioId,
        },
      };
    case "removeScenario":
      return { title: `Removed scenario ${input.scenarioId}` };
    case "addMetric":
      return {
        title: `Added metric ${input.id}`,
        target: { kind: "simulateView", mode: "metrics", itemId: input.id },
      };
    case "updateMetric":
      return {
        title: `Updated metric ${input.metricId}`,
        target: {
          kind: "simulateView",
          mode: "metrics",
          itemId: input.metricId,
        },
      };
    case "removeMetric":
      return { title: `Removed metric ${input.metricId}` };
    case "renameEntity":
      return {
        title: `Renamed ${renamedKindLabels[input.kind]} ${input.id} to ${input.to}`,
        target: renamedTarget(input, input.to),
      };
    case "deleteItemsByIds": {
      const net = targetNetOf(definition, input.targetComponentId);
      return {
        title: `Deleted ${input.items.length} item${
          input.items.length === 1 ? "" : "s"
        }`,
        items: input.items.map((item) => itemLabel(net, item)),
      };
    }
    case "commitNodePositions":
      return {
        title: `Moved ${input.commits.length} node${
          input.commits.length === 1 ? "" : "s"
        }`,
      };
    case "applyAutoLayout":
      return {
        title: input.askUserFirst
          ? "Requested auto-layout (awaiting user confirmation)"
          : "Auto-laid out the net",
      };
    default:
      return { title: prettifyToolName(toolName) };
  }
};
