/**
 * The editor's document: a flow definition in the engine's own shape, plus what the editor needs that the engine
 * has no place for. Each extra is named for the hole it fills (see the holes log).
 */
import { getCatalogEntry, stepOutputs } from "./catalog";
import { findEntityType, findPropertyType, mockEntityTypes } from "./mock-graph";
import {
  type TriggerKind,
  type TriggerNode,
  triggerDefinitions,
} from "./mock-triggers";

import type {
  EntityQuery,
  FilterCondition,
  FilterLeaf,
  FlowInputDefinition,
  PayloadKind,
  StepInputSource,
} from "./engine";

/** The Start block: always on the canvas, holds the flow's inputs, and can't be deleted. */
export const START_ID = "start";

/**
 * A step as the editor holds it. The engine's step types need `over` and `collect` on a for-each, so a for-each
 * that's just been placed can't be one yet: the engine has no draft shape.
 */
export type DraftActionStep = {
  kind: "action";
  stepId: string;
  actionDefinitionId: string;
  description: string;
  inputs: Record<string, StepInputSource>;
  /** `?ifrename=`, `?switch=`: a path renamed in place, by port; the card's port shows the name. */
  pathNames?: Record<string, string>;
  /** Answers added in the panel (Ask a person's "Add answer"), by port name, after the catalog's ports. */
  extraAnswers?: string[];
  /** `?switch=s3`: Default turned off, so the card has no Default port. */
  noDefault?: boolean;
};

export type DraftForEachStep = {
  kind: "for-each";
  stepId: string;
  description: string;
  over?: StepInputSource;
  steps: DraftStep[];
  collect?: { stepId: string; outputName: string; as: string };
  /** What one item is called, renamed in place; unset, the list's entity type in the singular ("supplier"). */
  itemLabel?: string;
  /** The own line the list's step had when it was deleted, so the List field can say which step is gone. Cleared when `over` changes. */
  overDeletedLabel?: string;
};

export type DraftStep = DraftActionStep | DraftForEachStep;

/** A source that a person picks: anything but a typed constant. */
export type RefSource = Exclude<StepInputSource, { kind: "constant" }>;

/**
 * MOCK: what a free-text value says when a reference is empty: other text in its place, or a whole other line (blank
 * drops the line). 26 Oct sync: every reference can take one.
 */
export type RefFallback = { mode: "text" | "line"; text: string };

/** MOCK: a free-text value mixing typed text and references. The engine takes one source per input. */
export type TemplatePart =
  | { kind: "text"; text: string }
  | { kind: "ref"; source: RefSource; fallback?: RefFallback };

export type ConditionOperator =
  | "equals"
  | "notEquals"
  | "contains"
  | "greaterThan"
  | "greaterThanOrEqual"
  | "lessThan"
  | "lessThanOrEqual"
  | "isEmpty"
  | "isNotEmpty"
  /** A date in a month (Journey 3: "Received date is in October 2026"). */
  | "isIn"
  /** A link to any of a list of entities (Journey 3: "Shipment is any of …"). */
  | "isAnyOf";

export type ConditionRow = {
  id: number;
  propertyBaseUrl: string;
  operator: ConditionOperator | null;
  value: string | number | null;
  /** MOCK: the picked values of a list operator ("is any of"), by label. */
  values?: string[];
  /** MOCK, editor side: a date relative to the run ("Today", "3 days ago"). The engine stores fixed dates only. */
  relative?: RelativeDate;
  /** MOCK: the value comes from an earlier step or a flow input. The engine's condition values are constants. */
  valueSource?: StepInputSource;
};

/** MOCK: a date relative to the run (Attio's date menu). No engine shape. */
export type RelativeDate =
  | {
      kind:
        | "today"
        | "yesterday"
        | "weekAgo"
        | "monthAgo"
        | "startOfMonth"
        | "startOfLastMonth";
    }
  | { kind: "daysAgo"; days: number }
  | {
      kind: "interval";
      amount: number;
      unit: IntervalUnit;
      direction: "ago" | "fromNow";
      /** What the interval counts from: the moment the step runs, or the moment the flow started. */
      anchor: "stepRun" | "flowStart";
    };

export const intervalUnits = [
  "minutes",
  "hours",
  "days",
  "weeks",
  "months",
] as const;
export type IntervalUnit = (typeof intervalUnits)[number];

/** A group of conditions inside the builder: its own and/or (J3 A1's grey box). */
export type QueryGroup = {
  id: number;
  conjunction: "and" | "or";
  conditions: ConditionRow[];
};

/** A condition row about the value itself rather than one of its entity's properties. */
export const VALUE_SUBJECT = "value";

/** The query builder's state for a Find entities step: a type and rows joined by AND. */
export type QueryDraft = {
  entityTypeBaseUrl?: string;
  /** MOCK: the entity type comes from an earlier step or a flow input. The engine's query is one constant. */
  entityTypeSource?: StepInputSource;
  conditions: ConditionRow[];
  /** How the top-level rows combine; "and" when unset. */
  conjunction?: "and" | "or";
  /** Grouped rows, each a nested and/or. */
  groups?: QueryGroup[];
};

/** MOCK: one change to a property for Update entity, before it becomes a `PropertyPatch` (#10060). */
export type PatchDraft = {
  id: number;
  propertyBaseUrl: string;
  source: StepInputSource | null;
};

/** Order on the canvas. These are not data wires: the engine orders steps by the values they take. */
export type Wire = {
  id: string;
  source: string;
  /** "next", or the output a branch port stands for (an If's `true` or `false`). */
  sourcePort: string;
  target: string;
};

export type EditorDocument = {
  name: string;
  inputs: FlowInputDefinition[];
  steps: DraftStep[];
  positions: Record<string, { x: number; y: number }>;
  wires: Wire[];
  /** MOCK: free-text fields, keyed `stepId.inputName`. */
  templates: Record<string, TemplatePart[]>;
  /** MOCK: the names of deleted steps, so a value that still reads one can say which ("… no longer exists"). */
  removedLabels?: Record<string, string>;
  /** MOCK: list fields holding several sources, keyed `stepId.inputName`. */
  lists: Record<string, StepInputSource[]>;
  /** Query builder state, keyed `stepId.inputName`; compiled into a constant `EntityQuery` or `FilterCondition`. */
  queries: Record<string, QueryDraft>;
  /** MOCK: Update entity's changes, keyed by step id. */
  patches: Record<string, PatchDraft[]>;
  /** Triggers attached to the flow, listed on Start (editor layer: the engine definition has inputs, not triggers). */
  triggers: TriggerNode[];
  startDescription: string;
  /** MOCK: the entity type of each `EntityId` flow input. `FlowInputDefinition` has no field for it. */
  inputEntityTypes: Record<string, string>;
  /** MOCK: each flow input's default for the run form. `FlowInputDefinition` has no default. */
  inputDefaults?: Record<string, unknown>;
  /**
   * MOCK: the outputs the user marked "Show in run history", keyed `stepId.outputName` (Ciarán, 4 Nov: "important
   * output" is a flag on each output of each node). Unset means the defaults (`defaultFlaggedOutputs`).
   */
  flaggedOutputs?: string[];
};

export const fieldKey = (stepId: string, inputName: string) =>
  `${stepId}.${inputName}`;

export const emptyDocument = (name = "Untitled flow"): EditorDocument => ({
  name,
  inputs: [],
  steps: [],
  positions: { [START_ID]: { x: 360, y: 220 } },
  wires: [],
  templates: {},
  lists: {},
  queries: {},
  patches: {},
  triggers: [],
  startDescription: "",
  inputEntityTypes: {},
});

/** Start's second line on the canvas: its description, else the input names once triggers fill them, else "Flow inputs". */
export const startSubtitle = (document: EditorDocument) =>
  document.startDescription && document.startDescription !== "Flow inputs"
    ? document.startDescription
    : document.triggers.length > 0 && document.inputs.length > 0
      ? document.inputs.map((input) => input.label).join(", ")
      : "Flow inputs";

export const findTrigger = (document: EditorDocument, id: string) =>
  document.triggers.find((trigger) => trigger.id === id);

export const isTriggerId = (document: EditorDocument, id: string) =>
  document.triggers.some((trigger) => trigger.id === id);

/** Attaches a trigger to the flow. Triggers are listed on Start, never drawn on the canvas (22 Oct). */
export const addTrigger = (
  document: EditorDocument,
  kind: TriggerKind,
): { document: EditorDocument; triggerId: string } => {
  let triggerId: string = kind;
  for (let index = 2; isTriggerId(document, triggerId); index += 1) {
    triggerId = `${kind}${index}`;
  }
  return {
    triggerId,
    document: {
      ...document,
      triggers: [
        ...document.triggers,
        {
          id: triggerId,
          kind,
          description: "",
          settings: triggerDefinitions[kind].defaults(),
        },
      ],
    },
  };
};

export const removeTrigger = (
  document: EditorDocument,
  triggerId: string,
): EditorDocument => ({
  ...document,
  triggers: document.triggers.filter((trigger) => trigger.id !== triggerId),
  wires: document.wires.filter((wire) => wire.source !== triggerId),
});

export const updateTrigger = (
  document: EditorDocument,
  triggerId: string,
  update: (trigger: TriggerNode) => TriggerNode,
): EditorDocument => ({
  ...document,
  triggers: document.triggers.map((trigger) =>
    trigger.id === triggerId ? update(trigger) : trigger,
  ),
});

/** Every step, with the id of the for-each it sits in, outer steps first. */
export const flattenSteps = (
  steps: DraftStep[],
  parentId: string | null = null,
): { step: DraftStep; parentId: string | null }[] =>
  steps.flatMap((step) => [
    { step, parentId },
    ...(step.kind === "for-each" ? flattenSteps(step.steps, step.stepId) : []),
  ]);

export const findStep = (document: EditorDocument, stepId: string) =>
  flattenSteps(document.steps).find(({ step }) => step.stepId === stepId);

/** Tracing what an entity value is, so pickers can offer that type's properties (and a for-each can name its item).
 * MOCK-ish: the engine's `EntityId` kind carries no entity type, so the editor follows sources back to a Find
 * entities query to learn it. */
export const entityTypeOf = (
  document: EditorDocument,
  source: StepInputSource | undefined,
  stepId: string,
  depth = 0,
): string | undefined => {
  if (!source || depth > 8) {
    return undefined;
  }
  switch (source.kind) {
    case "item": {
      const parentId = findStep(document, stepId)?.parentId;
      const parent = parentId ? findStep(document, parentId)?.step : undefined;
      return parent?.kind === "for-each"
        ? entityTypeOf(document, parent.over, parent.stepId, depth + 1)
        : undefined;
    }
    case "step-output": {
      const producer = findStep(document, source.stepId)?.step;
      if (producer?.kind !== "action") {
        return undefined;
      }
      if (producer.actionDefinitionId === "queryEntities") {
        return document.queries[fieldKey(producer.stepId, "query")]
          ?.entityTypeBaseUrl;
      }
      // Create entity makes an entity of the type it was given.
      if (producer.actionDefinitionId === "createEntity") {
        const given = producer.inputs.entityTypeId;
        return given?.kind === "constant"
          ? mockEntityTypes.find(
              (type) => type.entityTypeId === given.payload.value,
            )?.baseUrl
          : undefined;
      }
      // List steps pass on their items' kind.
      const passOn =
        producer.inputs.items ??
        producer.inputs.value ??
        producer.inputs.entityId;
      return entityTypeOf(document, passOn, producer.stepId, depth + 1);
    }
    case "flow-input":
      return document.inputEntityTypes[source.inputName];
    case "constant":
      return undefined;
  }
};

/**
 * MOCK: an item source that reads one property of the item ("supplier › Certificate link"). The engine's `item`
 * source carries no property path, so the editor adds the property's base URL to the source object.
 */
export const itemPropertySource = (propertyBaseUrl: string): StepInputSource =>
  ({ kind: "item", propertyBaseUrl }) as StepInputSource;

/** The property an item source reads, or undefined when it refers to the whole item. */
export const itemPropertyOf = (source: StepInputSource) =>
  source.kind === "item" && "propertyBaseUrl" in source
    ? findPropertyType(String(source.propertyBaseUrl))
    : undefined;

const singular = (word: string) =>
  word.endsWith("ies")
    ? `${word.slice(0, -3)}y`
    : word.endsWith("s") && !word.endsWith("ss")
      ? word.slice(0, -1)
      : word;

/** The for-each's own name for one item when nothing is renamed: derived from its list, never typed. */
const autoItemName = (
  document: EditorDocument,
  forEach: DraftForEachStep,
): string => {
  const typeName = findEntityType(
    entityTypeOf(document, forEach.over, forEach.stepId),
  )?.title.toLowerCase();
  const source = forEach.over;
  let base = typeName ?? "item";
  if (!typeName && source?.kind === "step-output") {
    const producer = findStep(document, source.stepId)?.step;
    const output =
      producer?.kind === "action"
        ? stepOutputs(producer).find(({ name }) => name === source.outputName)
        : undefined;
    if (
      output?.payloadKind === "EntityId" ||
      /entit/i.test(source.outputName)
    ) {
      base = "entity";
    } else if (output?.payloadKind !== undefined && output.label) {
      const label = output.label.toLowerCase();
      base = /^(items?|values?|list)$/.test(label) ? "item" : singular(label);
    }
  }
  // A loop inside a loop with the same name counts up: "supplier 2".
  let depth = 1;
  let parentId = findStep(document, forEach.stepId)?.parentId;
  while (parentId) {
    const parent = findStep(document, parentId)?.step;
    if (parent?.kind === "for-each") {
      const outer = autoItemName(document, parent);
      if (outer.replace(/ \d+$/, "") === base) {
        depth += 1;
      }
    }
    parentId = findStep(document, parentId)?.parentId;
  }
  return depth > 1 ? `${base} ${depth}` : base;
};

/**
 * What a for-each calls one item, worked out from its list: "supplier", "certificate", "entity", "item", "supplier 2".
 * A stored rename shows only behind `?itemrow=on`.
 */
export const itemName = (document: EditorDocument, forEachId: string) => {
  const forEach = findStep(document, forEachId)?.step;
  if (forEach?.kind !== "for-each") {
    return "item";
  }
  return autoItemName(document, forEach);
};

export const mapSteps = (
  steps: DraftStep[],
  update: (step: DraftStep) => DraftStep,
): DraftStep[] =>
  steps.map((step) => {
    const updated = update(step);
    return updated.kind === "for-each"
      ? { ...updated, steps: mapSteps(updated.steps, update) }
      : updated;
  });

const removeFromSteps = (steps: DraftStep[], stepId: string): DraftStep[] =>
  steps
    .filter((step) => step.stepId !== stepId)
    .map((step) =>
      step.kind === "for-each"
        ? { ...step, steps: removeFromSteps(step.steps, stepId) }
        : step,
    );

export const stepTitle = (step: DraftStep) =>
  step.kind === "for-each"
    ? "For each"
    : (getCatalogEntry(step.actionDefinitionId)?.title ??
      step.actionDefinitionId);

/** What a step is called on screen: its description, or its type when it has none. */
export const stepLabel = (step: DraftStep) =>
  step.description || stepTitle(step);

/** A step id from its title, unique in the document, as the engine's builder writes them (`findSuppliers`). */
export const newStepId = (document: EditorDocument, title: string) => {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+(.)?/g, (_, next: string | undefined) =>
      next ? next.toUpperCase() : "",
    );
  const taken = new Set(
    flattenSteps(document.steps).map(({ step }) => step.stepId),
  );
  let candidate = base;
  for (
    let index = 2;
    taken.has(candidate) ||
    candidate === START_ID ||
    isTriggerId(document, candidate);
    index++
  ) {
    candidate = `${base}${index}`;
  }
  return candidate;
};

export type Placement = {
  /** Wire the new step after this step (or Start), on this port. */
  after?: { stepId: string; port: string };
  /** Put the new step inside this for-each. */
  parentId?: string | null;
  position?: { x: number; y: number };
};

// ↳ Current: 200 px cards, 96 px between them.
const stepWidth = 200;
const columnGap = 96;

export const addStep = (
  document: EditorDocument,
  catalogId: string,
  placement: Placement,
): { document: EditorDocument; stepId: string } => {
  const entry = getCatalogEntry(catalogId);
  const title = entry?.title ?? catalogId;
  const stepId = newStepId(document, title);

  const step: DraftStep =
    catalogId === "forEach"
      ? { kind: "for-each", stepId, description: "", steps: [] }
      : {
          kind: "action",
          stepId,
          actionDefinitionId: catalogId,
          description: "",
          inputs: {},
        };

  const parentId =
    placement.parentId !== undefined
      ? placement.parentId
      : placement.after
        ? (findStep(document, placement.after.stepId)?.parentId ?? null)
        : null;

  const afterPosition = placement.after
    ? document.positions[placement.after.stepId]
    : undefined;
  const siblingsAfter = placement.after
    ? document.wires.filter(
        (wire) =>
          wire.source === placement.after?.stepId &&
          wire.sourcePort === placement.after.port,
      ).length
    : 0;
  const portIndex = placement.after && placement.after.port === "false" ? 1 : 0;

  const position =
    placement.position ??
    (afterPosition
      ? {
          x:
            afterPosition.x +
            (placement.after?.stepId === parentId ? 32 : stepWidth + columnGap),
          y: afterPosition.y + (siblingsAfter + portIndex) * 120,
        }
      : { x: 120, y: 80 });

  const insert = (steps: DraftStep[]): DraftStep[] =>
    parentId === null
      ? [...steps, step]
      : steps.map((candidate) =>
          candidate.kind === "for-each"
            ? candidate.stepId === parentId
              ? { ...candidate, steps: [...candidate.steps, step] }
              : { ...candidate, steps: insert(candidate.steps) }
            : candidate,
        );

  const wires =
    placement.after && placement.after.stepId !== parentId
      ? [
          ...document.wires,
          {
            id: `${placement.after.stepId}:${placement.after.port}->${stepId}`,
            source: placement.after.stepId,
            sourcePort: placement.after.port,
            target: stepId,
          },
        ]
      : document.wires;

  return {
    stepId,
    document: {
      ...document,
      steps:
        parentId === null ? [...document.steps, step] : insert(document.steps),
      positions: { ...document.positions, [stepId]: position },
      wires,
    },
  };
};

/**
 * The line a deleted step leaves in a For each's List field. `own-line.ts` reads this module, so it cannot be imported
 * here: the editor registers `ownLine` once (`properties-panel.tsx`); until then the description or kind stands in.
 */
let deletedStepLine: (document: EditorDocument, step: DraftStep) => string = (
  _document,
  step,
) => stepLabel(step);
export const setDeletedStepLine = (
  line: (document: EditorDocument, step: DraftStep) => string,
) => {
  deletedStepLine = line;
};

export const removeStep = (
  document: EditorDocument,
  stepId: string,
): EditorDocument => {
  const removed = findStep(document, stepId);
  const removedIds = new Set(
    removed
      ? flattenSteps([removed.step]).map(({ step }) => step.stepId)
      : [stepId],
  );
  const referencesRemoved = (source: StepInputSource | undefined) =>
    source?.kind === "step-output" && removedIds.has(source.stepId);

  const removedLines = new Map(
    (removed ? flattenSteps([removed.step]) : []).map(({ step }) => [
      step.stepId,
      deletedStepLine(document, step),
    ]),
  );

  return {
    ...document,
    steps: mapSteps(removeFromSteps(document.steps, stepId), (step) =>
      step.kind === "action"
        ? {
            ...step,
            inputs: Object.fromEntries(
              Object.entries(step.inputs).filter(
                ([, source]) => !referencesRemoved(source),
              ),
            ),
          }
        : step.over?.kind === "step-output" && removedIds.has(step.over.stepId)
          ? {
              ...step,
              overDeletedLabel: removedLines.get(step.over.stepId),
            }
          : step,
    ),
    wires: document.wires.filter(
      (wire) => !removedIds.has(wire.source) && !removedIds.has(wire.target),
    ),
    removedLabels: {
      ...document.removedLabels,
      ...Object.fromEntries(
        (removed ? flattenSteps([removed.step]) : []).map(({ step }) => [
          step.stepId,
          stepLabel(step),
        ]),
      ),
    },
  };
};

/** The names of deleted steps that one of this step's inputs still reads (its fields, lists and text), each once. */
export const brokenSourceLabels = (
  document: EditorDocument,
  stepId: string,
): string[] => {
  const found = findStep(document, stepId);
  const gone = new Set<string>();
  const check = (source: { kind: string; stepId?: string } | undefined) => {
    if (
      source?.kind === "step-output" &&
      source.stepId !== undefined &&
      !findStep(document, source.stepId)
    ) {
      gone.add(source.stepId);
    }
  };
  if (found?.step.kind === "action") {
    Object.values(found.step.inputs).forEach(check);
  }
  const prefix = `${stepId}.`;
  for (const [key, sources] of Object.entries(document.lists)) {
    if (key.startsWith(prefix)) {
      sources.forEach(check);
    }
  }
  for (const [key, parts] of Object.entries(document.templates)) {
    if (key.startsWith(prefix)) {
      parts.forEach((part) => part.kind === "ref" && check(part.source));
    }
  }
  return [...gone].map((id) => document.removedLabels?.[id] ?? id);
};

export const updateStep = (
  document: EditorDocument,
  stepId: string,
  update: (step: DraftStep) => DraftStep,
): EditorDocument => ({
  ...document,
  steps: mapSteps(document.steps, (step) =>
    step.stepId === stepId ? update(step) : step,
  ),
});

export const setInputSource = (
  document: EditorDocument,
  stepId: string,
  inputName: string,
  source: StepInputSource | null,
): EditorDocument =>
  updateStep(document, stepId, (step) => {
    if (step.kind !== "action") {
      return step;
    }
    const inputs = { ...step.inputs };
    if (source) {
      inputs[inputName] = source;
    } else {
      delete inputs[inputName];
    }
    return { ...step, inputs };
  });

/** Steps that come before `stepId` on the canvas, nearest first: what its inputs may take values from. */
export const earlierStepIds = (
  document: EditorDocument,
  stepId: string,
): string[] => {
  const incoming = (target: string) =>
    document.wires
      .filter((wire) => wire.target === target)
      .map((wire) => wire.source);

  const seen = new Set<string>();
  const order: string[] = [];
  let frontier = [stepId];

  while (frontier.length > 0) {
    const next: string[] = [];
    for (const current of frontier) {
      const parentId = findStep(document, current)?.parentId;
      // A step inside a for-each comes after whatever comes before the for-each.
      const before = [...incoming(current), ...(parentId ? [parentId] : [])];
      for (const candidate of before) {
        if (
          !seen.has(candidate) &&
          candidate !== START_ID &&
          !isTriggerId(document, candidate)
        ) {
          seen.add(candidate);
          order.push(candidate);
          next.push(candidate);
        }
      }
    }
    frontier = next;
  }

  return order;
};

/** The supplier review's flagged outputs before anyone changes them: its suppliers, certificates and emails. */
const defaultFlaggedOutputs = [
  "findSuppliers.entities",
  "fetchCertificate.fileEntity",
  "sendReviewEmail.messageId",
];

export const outputKey = (stepId: string, outputName: string) =>
  `${stepId}.${outputName}`;

/** The outputs the History Outputs column lists, in flow order. */
export const flaggedOutputsOf = (document: EditorDocument): string[] =>
  document.flaggedOutputs ??
  defaultFlaggedOutputs.filter((key) =>
    Boolean(findStep(document, key.split(".")[0] ?? "")),
  );

export const isOutputFlagged = (
  document: EditorDocument,
  stepId: string,
  outputName: string,
) => flaggedOutputsOf(document).includes(outputKey(stepId, outputName));

export const toggleOutputFlag = (
  document: EditorDocument,
  stepId: string,
  outputName: string,
): EditorDocument => {
  const key = outputKey(stepId, outputName);
  const current = flaggedOutputsOf(document);
  return {
    ...document,
    flaggedOutputs: current.includes(key)
      ? current.filter((flagged) => flagged !== key)
      : [...current, key],
  };
};

/** Which steps read an output, for the "used by" chips (D26 A). */
export const usersOf = (
  document: EditorDocument,
  match: (source: StepInputSource) => boolean,
): string[] => {
  const users = new Set<string>();
  for (const { step } of flattenSteps(document.steps)) {
    if (step.kind === "action") {
      for (const source of Object.values(step.inputs)) {
        if (match(source)) {
          users.add(step.stepId);
        }
      }
    } else if (step.over && match(step.over)) {
      users.add(step.stepId);
    }
  }
  for (const [key, parts] of Object.entries(document.templates)) {
    if (parts.some((part) => part.kind === "ref" && match(part.source))) {
      users.add(key.split(".")[0]!);
    }
  }
  for (const [key, items] of Object.entries(document.lists)) {
    if (items.some(match)) {
      users.add(key.split(".")[0]!);
    }
  }
  for (const [stepId, patches] of Object.entries(document.patches)) {
    if (patches.some((patch) => patch.source && match(patch.source))) {
      users.add(stepId);
    }
  }
  return [...users];
};

/**
 * The engine input a free-text value stands for. One reference and no text is a real connection; text alone is a
 * constant. Text with references has no engine shape, so it returns `null` and the field is marked as mock.
 */
export const templateToSource = (
  parts: TemplatePart[],
): StepInputSource | null | undefined => {
  const meaningful = parts.filter(
    (part) => part.kind === "ref" || part.text.trim() !== "",
  );
  if (meaningful.length === 0) {
    return undefined;
  }
  if (meaningful.length === 1 && meaningful[0]!.kind === "ref") {
    return meaningful[0]!.source;
  }
  if (meaningful.every((part) => part.kind === "text")) {
    return {
      kind: "constant",
      payload: {
        kind: "Text",
        value: parts
          .map((part) => (part.kind === "text" ? part.text : ""))
          .join(""),
      },
    };
  }
  return null;
};

/** The engine input a list field stands for, or `null` when it mixes sources, which the engine can't hold. */
export const listToSource = (
  items: StepInputSource[],
  kind: PayloadKind,
): StepInputSource | null | undefined => {
  if (items.length === 0) {
    return undefined;
  }
  if (items.every((item) => item.kind === "constant")) {
    return {
      kind: "constant",
      payload: {
        kind,
        value: items.map(
          (item) => (item as { payload: { value: unknown } }).payload.value,
        ),
      },
    };
  }
  if (items.length === 1) {
    const [only] = items;
    return only!.kind === "constant" ? only : { ...only!, wrap: true };
  }
  return null;
};

const graphOperator: Partial<Record<ConditionOperator, string>> = {
  equals: "equal",
  notEquals: "notEqual",
  greaterThan: "greater",
  greaterThanOrEqual: "greaterOrEqual",
  lessThan: "less",
  lessThanOrEqual: "lessOrEqual",
};

/**
 * The graph filter a query draft stands for, in the shape `queryEntities` takes. The graph has no plain "contains"
 * for text, so that row is dropped here (a hole: two condition languages).
 */
export const queryDraftToEntityQuery = (draft: QueryDraft): EntityQuery => {
  const clause = (row: ConditionRow): unknown => {
    // The empty "Where" row has no attribute yet.
    if (!row.propertyBaseUrl) {
      return null;
    }
    const path = { path: ["properties", row.propertyBaseUrl] };
    if (row.operator === "isEmpty" || row.operator === "isNotEmpty") {
      const exists = { exists: path };
      return row.operator === "isEmpty" ? { not: exists } : exists;
    }
    // Relative dates and "is in month" are editor mocks: they have no graph filter.
    const operator =
      row.operator && !row.relative ? graphOperator[row.operator] : undefined;
    return operator && row.value !== null
      ? { [operator]: [path, { parameter: row.value }] }
      : null;
  };
  const combine = (conjunction: "and" | "or" | undefined, parts: unknown[]) =>
    conjunction === "or" ? { any: parts } : { all: parts };
  const rows = draft.conditions.map(clause).filter((part) => part !== null);
  const groups = (draft.groups ?? []).map((group) =>
    combine(
      group.conjunction,
      group.conditions.map(clause).filter((part) => part !== null),
    ),
  );
  const conditions = combine(draft.conjunction, [...rows, ...groups]);
  const typeClause = draft.entityTypeBaseUrl
    ? [
        {
          equal: [
            { path: ["type", "baseUrl"] },
            { parameter: draft.entityTypeBaseUrl },
          ],
        },
      ]
    : [];
  return {
    filter: { all: [...typeClause, conditions] },
  } as unknown as EntityQuery;
};

/** The engine condition a condition draft stands for, reading entity properties or the value itself. */
export const queryDraftToFilterCondition = (
  draft: QueryDraft,
  valueKind: PayloadKind = "Text",
): FilterCondition | null => {
  const leaf = (row: ConditionRow): FilterLeaf | null => {
    // Relative dates and "is in month" are editor mocks with no engine value.
    if (
      !row.propertyBaseUrl ||
      !row.operator ||
      row.relative ||
      row.operator === "isIn"
    ) {
      return null;
    }
    const property = findPropertyType(row.propertyBaseUrl);
    const readsEntity = row.propertyBaseUrl !== VALUE_SUBJECT;
    const payloadKind = property?.payloadKind ?? valueKind;
    const subject = readsEntity
      ? {
          kind: "entityProperty" as const,
          propertyTypeBaseUrl: row.propertyBaseUrl,
          payloadKind,
        }
      : { kind: "input" as const, payloadKind };
    if (row.operator === "isEmpty" || row.operator === "isNotEmpty") {
      return {
        kind: "condition",
        subject,
        operator: row.operator,
      } as FilterLeaf;
    }
    return row.value === null
      ? null
      : ({
          kind: "condition",
          subject,
          operator: row.operator,
          value: { kind: payloadKind, value: row.value },
        } as FilterLeaf);
  };
  const leaves = (rows: ConditionRow[]) =>
    rows.map(leaf).filter((candidate): candidate is FilterLeaf => !!candidate);
  const groups = (draft.groups ?? [])
    .map((group) => ({
      kind: group.conjunction === "or" ? "any" : "all",
      conditions: leaves(group.conditions),
    }))
    .filter((group) => group.conditions.length > 0);
  const all = [...leaves(draft.conditions), ...groups];
  return all.length > 0
    ? ({
        kind: draft.conjunction === "or" ? "any" : "all",
        conditions: all,
      } as FilterCondition)
    : null;
};
