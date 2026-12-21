import { typedKeys } from "@local/advanced-types/typed-entries";
import { canConnect } from "@local/hash-isomorphic-utils/flows/can-connect";
import { createStepShapeResolver } from "@local/hash-isomorphic-utils/flows/step-shapes";

import { findStep, getStepName } from "../shared/find-step";
import { getNameLabel } from "../shared/name-label";
import { getStepOutputLabel } from "../shared/picked-property";
import { getActionDefinition } from "../shared/step-display";
import { getStepsBefore } from "../shared/step-order";
import { getFlowInputLabel } from "../shared/value-display";
import { indexValueUses } from "../shared/value-uses";

import type { BaseUrl } from "@blockprotocol/type-system";
import type {
  ConnectionSource,
  ConnectionTarget,
} from "@local/hash-isomorphic-utils/flows/can-connect";
import type {
  ActionDefinition,
  FallbackValueSource,
  FlowActionDefinitionId,
  FlowDefinition,
  FlowInputDefinition,
  InputDefinition,
  PayloadKind,
  StepInputSource,
  ValueSource,
} from "@local/hash-isomorphic-utils/flows/types";
import type { FlowDefinitionDiagnosticCode } from "@local/hash-isomorphic-utils/flows/validate-flow-definition";

export const flowInputsLabel = "Flow inputs";

/** Problems with a value whose source no longer exists. */
export const goneSourceCodes = new Set<FlowDefinitionDiagnosticCode>([
  "unknownStep",
  "unknownFlowInput",
  "unknownStepOutput",
]);

/** Problems with where a value comes from, shown as a red chip in place of the value. */
export const brokenSourceCodes = new Set<FlowDefinitionDiagnosticCode>([
  ...goneSourceCodes,
  "stepNotInScope",
  "selfReference",
  "itemOutsideForEach",
]);

/**
 * What can feed an input of a step: the kinds it accepts, and whether it's an array and required. An input that takes
 * its kind from another (see `KindFrom`) accepts the kind connected to that one, or while nothing is, any kind that
 * one accepts.
 */
export const getInputTarget = ({
  flowDefinition,
  stepId,
  input,
  actionDefinition,
}: {
  flowDefinition: FlowDefinition<string>;
  stepId: string;
  input: InputDefinition;
  actionDefinition: ActionDefinition<FlowActionDefinitionId>;
}): ConnectionTarget => {
  const { array, required } = input;

  if ("oneOfPayloadKinds" in input) {
    return { oneOfPayloadKinds: input.oneOfPayloadKinds, array, required };
  }

  const connectedKind = createStepShapeResolver(flowDefinition).getInputKind(
    stepId,
    input.kindFrom,
  );

  if (connectedKind) {
    return { oneOfPayloadKinds: [connectedKind], array, required };
  }

  const kindSource = actionDefinition.inputs.find(
    ({ name }) => name === input.kindFrom,
  );

  return {
    oneOfPayloadKinds:
      kindSource && "oneOfPayloadKinds" in kindSource
        ? kindSource.oneOfPayloadKinds
        : [],
    array,
    required,
  };
};

/** Identifies where a value comes from, among the values that can feed an input. */
export const getSourceKey = (source: StepInputSource): string => {
  switch (source.kind) {
    case "flow-input":
      return `flow-input:${source.inputName}`;
    case "step-output":
      return `step-output:${JSON.stringify([source.stepId, source.outputName])}`;
    /* The picker shows the value, and the fallback has a picker of its own. */
    case "fallback":
      return getSourceKey(source.primary);
    default:
      return source.kind;
  }
};

export type SourceOption = {
  source: Exclude<ValueSource, { kind: "constant" }>;
  /** The value's own name, e.g. "Certificate link". */
  label: string;
  /** Where the value comes from: "Start · Flow inputs", or the step that gives it. */
  from: string;
  shape: ConnectionSource;
};

/** The steps among `steps` that one of them runs after, directly or not, nearest first. */
const getEarlierSteps = (
  steps: FlowDefinition<string>["steps"],
  stepId: string,
) => {
  const stepsBefore = getStepsBefore(steps);
  const earlier = new Set<string>();
  let frontier = [stepId];

  while (frontier.length > 0) {
    frontier = [
      ...new Set(frontier.flatMap((id) => stepsBefore.get(id) ?? [])),
    ].filter((id) => id !== stepId && !earlier.has(id));

    for (const id of frontier) {
      earlier.add(id);
    }
  }

  return [...earlier].flatMap(
    (id) => steps.find((step) => step.stepId === id) ?? [],
  );
};

/** The note under a field whose connection skips its step when the value is missing. */
export const getSkipNote = (source: StepInputSource | undefined) =>
  source && "whenMissing" in source && source.whenMissing === "skip"
    ? "Skip this step if the value is missing"
    : undefined;

/** A connected value as one of a `FallbackSource`'s two, which are always read and never skip the step alone. */
const toFallbackValue = ({
  whenMissing: _whenMissing,
  access: _access,
  ...value
}: SourceOption["source"]): FallbackValueSource => value;

/**
 * The value an input takes when it's present: its source, or the value of one with a fallback. Undefined for none, a
 * constant or a value built from several, which have no fallback.
 */
export const getMissableValue = (
  source: StepInputSource | undefined,
): FallbackValueSource | undefined => {
  if (source?.kind === "fallback") {
    return source.primary;
  }

  return source?.kind === "flow-input" ||
    source?.kind === "step-output" ||
    source?.kind === "item"
    ? toFallbackValue(source)
    : undefined;
};

/**
 * The input's source with `fallback` used when its value is missing, or, with `null`, skipping its step instead.
 * The fallback is wrapped as its value is, so that both feed the input alike.
 */
export const setFallback = (
  value: FallbackValueSource,
  fallback: SourceOption["source"] | null,
): StepInputSource => {
  if (!fallback) {
    return { ...value, whenMissing: "skip" };
  }

  const { wrap: _wrap, ...unwrapped } = toFallbackValue(fallback);

  return {
    kind: "fallback",
    primary: value,
    fallback: value.wrap ? { ...unwrapped, wrap: true } : unwrapped,
  };
};

/**
 * The values that can stand in for an input's missing value: those `getSourceOptions` offers the input with the same
 * shape as the value, other than the value itself.
 */
export const getFallbackOptions = ({
  sources: { item, flowInputs, earlierSteps },
  value,
  valueShape,
}: {
  sources: ReturnType<typeof getSourceOptions>;
  value: FallbackValueSource;
  valueShape: ConnectionSource;
}): SourceOption[] =>
  [...(item ? [item] : []), ...flowInputs, ...earlierSteps].filter(
    ({ source, shape }) =>
      shape.payloadKind === valueShape.payloadKind &&
      shape.array === valueShape.array &&
      getSourceKey(source) !== getSourceKey(value),
  );

/**
 * The values that can feed an input of a step: inside a for-each step, its item, wrapped into a list for an input
 * that takes one; the flow's inputs; and the outputs of every step it runs after, nearest first, which inside a
 * for-each step are the steps before it there, then those before the for-each step. Only those `canConnect` accepts
 * are offered.
 *
 * A value that may be missing is offered to a required input too, connected so that the step is skipped when it is
 * (`whenMissing: "skip"`).
 */
export const getSourceOptions = ({
  flowDefinition,
  stepId,
  target,
  getItemName,
  propertyTitles,
}: {
  flowDefinition: FlowDefinition<string>;
  stepId: string;
  target: ConnectionTarget;
  /** What one item of a for-each step's list is called. */
  getItemName: (forEachStepId: string) => string;
  /** Titles of properties read by steps in the flow, used to name type-parameter outputs such as Read entity's. */
  propertyTitles?: ReadonlyMap<BaseUrl, string>;
}): {
  item: SourceOption | null;
  flowInputs: SourceOption[];
  earlierSteps: SourceOption[];
} => {
  const shapes = createStepShapeResolver(flowDefinition);
  const skips = (shape: ConnectionSource) => target.required && !shape.required;
  const fits = (shape: ConnectionSource | null): shape is ConnectionSource =>
    shape !== null &&
    canConnect({ source: shape, target, skipWhenMissing: skips(shape) }).ok;
  const connectedTo = (
    source: SourceOption["source"],
    shape: ConnectionSource,
  ): SourceOption["source"] =>
    skips(shape) ? { ...source, whenMissing: "skip" } : source;

  const parent = findStep(flowDefinition.steps, stepId)?.parent ?? null;
  const itemShape =
    parent && shapes.getSourceShape({ kind: "item" }, [parent.stepId]);
  const wrap =
    itemShape &&
    [false, true].find(
      (wrapped) => canConnect({ source: itemShape, target, wrap: wrapped }).ok,
    );
  const item: SourceOption | null =
    parent && itemShape && typeof wrap === "boolean"
      ? {
          source: wrap ? { kind: "item", wrap } : { kind: "item" },
          label: getItemName(parent.stepId),
          from: getStepName(parent),
          shape: itemShape,
        }
      : null;

  const flowInputs = flowDefinition.inputs.flatMap(
    ({ name, label, payloadKind, array, required }): SourceOption[] => {
      const shape = { payloadKind, array, required };

      return fits(shape)
        ? [
            {
              source: connectedTo(
                { kind: "flow-input", inputName: name },
                shape,
              ),
              label: getFlowInputLabel({ label, name }),
              from: `Start · ${flowInputsLabel}`,
              shape,
            },
          ]
        : [];
    },
  );

  const earlierSteps = [
    ...(parent ? getEarlierSteps(parent.steps, stepId) : []),
    ...getEarlierSteps(flowDefinition.steps, parent?.stepId ?? stepId),
  ].flatMap((step): SourceOption[] => {
    const outputNames =
      step.kind === "for-each"
        ? step.collect
          ? [step.collect.as]
          : []
        : (getActionDefinition(step.actionDefinitionId)?.outputs.map(
            ({ name }) => name,
          ) ?? []);

    return outputNames.flatMap((outputName): SourceOption[] => {
      const shape = shapes.getStepOutputShape(step.stepId, outputName);

      return fits(shape)
        ? [
            {
              source: connectedTo(
                { kind: "step-output", stepId: step.stepId, outputName },
                shape,
              ),
              label: getStepOutputLabel(step, outputName, propertyTitles),
              from: getStepName(step),
              shape,
            },
          ]
        : [];
    });
  });

  return { item, flowInputs, earlierSteps };
};

/**
 * How a picked value reads in its field, e.g. "Flow inputs › Entity type" or "For each › Supplier". `forEach` is the
 * for-each the step is in and what one item of its list is called.
 */
export const getSourceLabel = (
  flowDefinition: FlowDefinition<string>,
  source: StepInputSource,
  forEach: { stepId: string; itemName: string } | undefined,
  propertyTitles?: ReadonlyMap<BaseUrl, string>,
): string => {
  switch (source.kind) {
    case "flow-input": {
      const flowInput = flowDefinition.inputs.find(
        ({ name }) => name === source.inputName,
      );

      return `${flowInputsLabel} › ${flowInput ? getFlowInputLabel(flowInput) : getNameLabel(source.inputName)}`;
    }

    case "step-output": {
      const found = findStep(flowDefinition.steps, source.stepId);

      const outputLabel = found
        ? getStepOutputLabel(found.step, source.outputName, propertyTitles)
        : getNameLabel(source.outputName);

      return `${found ? getStepName(found.step) : source.stepId} › ${outputLabel}`;
    }

    /* Named after its for-each as a step's output is after its step, so a described one reads "Check suppliers ›
       Supplier". */
    case "item": {
      const found = forEach && findStep(flowDefinition.steps, forEach.stepId);

      return `${found ? getStepName(found.step) : "For each"} › ${forEach?.itemName ?? "item"}`;
    }

    /* One that can be typed shows in a text field instead. */
    case "constant":
      return "Fixed value";

    /* The fallback shows in a field of its own. */
    case "fallback":
      return getSourceLabel(
        flowDefinition,
        source.primary,
        forEach,
        propertyTitles,
      );

    /* An entity's properties and a person's attributes show as rows instead, each with its own value. */
    case "properties":
    case "property-patches":
    case "person-attributes":
      return "Several values";
  }
};

/**
 * Whether a value of each kind can be typed in its field as a fixed value. The typeable kinds come first, most
 * preferred first, since an input that accepts several takes the first of them.
 */
const canBeTyped = {
  Text: true,
  Number: true,
  Date: true,
  ActorType: false,
  Aggregation: false,
  Boolean: false,
  Category: false,
  DateTime: false,
  Duration: false,
  EntityId: false,
  EntityProperty: false,
  EntityQuery: false,
  FailedEntityProposal: false,
  FilterCondition: false,
  FormattedText: false,
  GoogleAccountId: false,
  GoogleSheet: false,
  PersistedEntityMetadata: false,
  PersonAttributes: false,
  PersonFilter: false,
  PropertyObjectWithMetadata: false,
  PropertyPatch: false,
  ProposedEntity: false,
  ProposedEntityWithResolvedLinks: false,
  SortKey: false,
  TextTransform: false,
  VersionedUrl: false,
  WebPage: false,
  WebSearchResult: false,
} satisfies Record<PayloadKind, boolean>;

const typedKinds = typedKeys(canBeTyped).filter((kind) => canBeTyped[kind]);

/**
 * The types a flow input can be given on Start: one value of a kind that can be typed, or an entity or a list of them,
 * which the run form picks. Not a list of typed values, which it can't take yet.
 */
export const flowInputTypes: Pick<
  FlowInputDefinition,
  "payloadKind" | "array"
>[] = [
  ...typedKinds.map((payloadKind) => ({ payloadKind, array: false })),
  { payloadKind: "EntityId", array: false },
  { payloadKind: "EntityId", array: true },
];

/** A fixed value that can be typed in its field, as it reads there: one text, number or date. */
export const getTypedConstant = (
  source: StepInputSource | undefined,
): { kind: PayloadKind; text: string } | null => {
  if (source?.kind !== "constant") {
    return null;
  }

  const { kind, value } = source.payload;

  return typedKinds.includes(kind) &&
    (typeof value === "string" || typeof value === "number")
    ? { kind, text: String(value) }
    : null;
};

/** The kind of a value typed for an input, or `null` if nothing it accepts can be typed. */
export const getTypedKind = (target: ConnectionTarget) =>
  target.array
    ? null
    : (typedKinds.find((kind) => target.oneOfPayloadKinds.includes(kind)) ??
      null);

/**
 * A new flow input that can feed an input when nothing else can: named after the input, and of a kind it accepts,
 * preferring text. `null` if it accepts no kind.
 */
export const getNewFlowInput = ({
  flowDefinition,
  inputName,
  target,
}: {
  flowDefinition: FlowDefinition<string>;
  inputName: string;
  target: ConnectionTarget;
}): FlowInputDefinition | null => {
  const payloadKind = target.oneOfPayloadKinds.includes("Text")
    ? "Text"
    : target.oneOfPayloadKinds[0];

  if (!payloadKind) {
    return null;
  }

  /* A name a step still refers to, e.g. that of a removed input, is taken too: the step would take the new input. */
  const takenNames = new Set(flowDefinition.inputs.map(({ name }) => name));
  const stepsUsing = indexValueUses(flowDefinition.steps);
  const isTaken = (name: string) =>
    takenNames.has(name) ||
    stepsUsing({ kind: "flow-input", inputName: name }).length > 0;
  let name = inputName;

  for (let index = 2; isTaken(name); index++) {
    name = `${inputName}${index}`;
  }

  return {
    name,
    label: getNameLabel(name),
    payloadKind,
    array: target.array,
    required: target.required,
  };
};
