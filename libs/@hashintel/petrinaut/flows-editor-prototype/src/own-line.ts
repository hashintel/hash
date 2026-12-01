/**
 * A step's own line, the one every surface puts first (same-kind-steps FINAL, 30 Nov): the person's description, else
 * a line built from the step's settings, else its kind. The kind sits on line 2.
 */
import { getCatalogEntry, stepOutputs } from "./catalog";
import { relativeLabel } from "./date-picker";
import {
  type ConditionOperator,
  type ConditionRow,
  type DraftStep,
  type EditorDocument,
  entityTypeOf,
  fieldKey,
  findStep,
  itemName,
  stepTitle,
} from "./document";
import { findEntityType, findPropertyType } from "./mock-graph";
import { kindLabel } from "./ui";

import type { StepInputSource } from "./engine";

const isFindEntities = (step: DraftStep) =>
  step.kind === "action" &&
  getCatalogEntry(step.actionDefinitionId)?.title === "Find entities";

const sourceName = (document: EditorDocument, source: StepInputSource) => {
  if (source.kind === "step-output") {
    const owner = findStep(document, source.stepId)?.step;
    const output =
      owner?.kind === "action"
        ? stepOutputs(owner).find((candidate) => candidate.name === source.outputName)
        : undefined;
    return output?.label ?? source.outputName;
  }
  if (source.kind === "flow-input") {
    return (
      document.inputs.find((input) => input.name === source.inputName)?.label ??
      source.inputName
    );
  }
  return "item";
};

/**
 * The operator's words, as the condition builder's menu words them for the property's type (the builder imports this
 * module's callers, so it cannot be imported here). "is" is left out: "status Active" reads without it.
 */
const operatorWords = (
  operator: ConditionOperator,
  kind: string | undefined,
): { text: string; takesValue: boolean } => {
  const date = kind === "Date";
  const words: Record<ConditionOperator, string> = {
    equals: "is",
    notEquals: "is not",
    contains: "contains",
    greaterThan: date ? "after" : "greater than",
    greaterThanOrEqual: date ? "at or after" : "at least",
    lessThan: date ? "before" : "less than",
    lessThanOrEqual: date ? "at or before" : "at most",
    isEmpty: "is empty",
    isNotEmpty: "is not empty",
    isIn: "is in month",
    isAnyOf: "is any of",
  };
  return {
    text: words[operator],
    takesValue: operator !== "isEmpty" && operator !== "isNotEmpty",
  };
};

const conditionText = (document: EditorDocument, row: ConditionRow) => {
  const property = findPropertyType(row.propertyBaseUrl);
  if (!property || !row.operator) {
    return null;
  }
  const operator = operatorWords(row.operator, property.payloadKind);
  const value = row.valueSource
    ? sourceName(document, row.valueSource)
    : row.relative
      ? relativeLabel(row.relative)
      : row.values && row.values.length > 0
        ? row.values.join(", ")
        : row.value === null
          ? undefined
          : String(row.value);
  const parts = [
    property.title.toLowerCase(),
    row.operator === "equals" ? undefined : operator.text,
    operator.takesValue ? value : undefined,
  ].filter((part): part is string => part !== undefined && part !== "");
  return parts.join(" ");
};

/** The line the step's settings say: "Suppliers with status Active", "For each supplier". Null when no rule applies. */
export const ruleLine = (
  document: EditorDocument,
  step: DraftStep,
): string | null => {
  if (step.kind === "for-each") {
    return step.over ? `For each ${itemName(document, step.stepId)}` : null;
  }
  if (!isFindEntities(step)) {
    return null;
  }
  const draft = document.queries[fieldKey(step.stepId, "query")];
  const plural = findEntityType(draft?.entityTypeBaseUrl)?.pluralTitle;
  if (!draft || !plural) {
    return null;
  }
  const texts = draft.conditions
    .map((row) => conditionText(document, row))
    .filter((text): text is string => text !== null);
  return texts.length === 0
    ? plural
    : `${plural} with ${texts.join(draft.conjunction === "or" ? " or " : " and ")}`;
};

/** What a step is called on screen: the person's text, else the rule's line, else the kind. */
export const ownLine = (document: EditorDocument, step: DraftStep): string =>
  step.description.trim() || ruleLine(document, step) || stepTitle(step);

/** A step with nothing set yet: its kind reads over "Not set up yet". */
export const notSetUp = (document: EditorDocument, step: DraftStep): boolean => {
  if (step.kind === "for-each") {
    return !step.over;
  }
  if (isFindEntities(step)) {
    const draft = document.queries[fieldKey(step.stepId, "query")];
    return (
      !draft?.entityTypeBaseUrl &&
      !draft?.entityTypeSource &&
      (draft?.conditions.length ?? 0) === 0
    );
  }
  // If and Switch keep their paths as wires: a path that leads somewhere is set up.
  if (
    step.kind === "action" &&
    ["If", "Switch"].includes(getCatalogEntry(step.actionDefinitionId)?.title ?? "") &&
    document.wires.some((wire) => wire.source === step.stepId)
  ) {
    return false;
  }
  const prefix = `${step.stepId}.`;
  const holds = (record: Record<string, unknown>) =>
    Object.keys(record).some((key) => key.startsWith(prefix));
  return (
    Object.keys(step.inputs).length === 0 &&
    !holds(document.templates) &&
    !holds(document.lists) &&
    !holds(document.queries) &&
    (document.patches[step.stepId]?.length ?? 0) === 0
  );
};

/** The type a step's first output has ("List of Suppliers", "Text"), or null when it has no output. */
export const outputType = (
  document: EditorDocument,
  step: DraftStep,
): string | null => {
  if (step.kind === "for-each") {
    return null;
  }
  if (isFindEntities(step)) {
    const plural = findEntityType(
      document.queries[fieldKey(step.stepId, "query")]?.entityTypeBaseUrl,
    )?.pluralTitle;
    if (plural) {
      return `List of ${plural}`;
    }
  }
  const output = stepOutputs(step)[0];
  // A list step's output has its list's item type ("List of Suppliers"; Find in list: "Supplier").
  if (output?.kindFrom && step.inputs.items) {
    const itemType = findEntityType(
      entityTypeOf(document, step.inputs.items, step.stepId),
    );
    return itemType
      ? output.array
        ? `List of ${itemType.pluralTitle}`
        : itemType.title
      : null;
  }
  return output ? kindLabel(output.payloadKind, output.array) : null;
};

/**
 * Line 2 of a step: its kind ("Find entities"; For each reads "Flow control", FE-COUNT-HOVER), as the Add step menu names it, "Not set up yet" when
 * nothing is set, or "Add a description…" when line 1 is already the kind (same-kind-steps FINAL, NAME-FIRST). The output's type shows on the output rows.
 */
export const lineTwo = (document: EditorDocument, step: DraftStep): string => {
  if (step.kind === "for-each") {
    return "Flow control";
  }
  if (notSetUp(document, step)) {
    return "Not set up yet";
  }
  // Set up, but nobody described it and no rule names it: line 1 is already the kind, so line 2 prompts for a
  // description instead of repeating it (header-kind-repeat ATTIO-PROMPT, 1 Dec).
  return !step.description.trim() && ruleLine(document, step) === null
    ? "Add a description…"
    : stepTitle(step);
};
