import { camelCase } from "lodash";
import { useState } from "react";

import { personAttributeValueTarget } from "@local/hash-isomorphic-utils/flows/built-sources";

import { getForEachScope } from "../../shared/item-name";
import {
  getKindIcon,
  getKindLabel,
  withArticle,
} from "../../shared/value-display";
import { SourceMenu } from "../input-field";
import {
  getNewFlowInput,
  getSourceKey,
  getSourceLabel,
  getSourceOptions,
  goneSourceCodes,
} from "../input-sources";
import { PropertyValueInput } from "../property-rows-field/property-value-input";

import type { RowSource, RowValue } from "../property-rows-field/property-form";
import type { BaseUrl } from "@blockprotocol/type-system";
import type { FlowEditor } from "@local/hash-isomorphic-utils/flows/flow-editor";
import type { FlowDefinition } from "@local/hash-isomorphic-utils/flows/types";
import type { FlowDefinitionDiagnosticWithStepId } from "@local/hash-isomorphic-utils/flows/validate-flow-definition";

type TypedKind = "Text" | "Number" | "Boolean";

/** The kinds of value a row can be given by typing, as the value menu offers them. */
const typeChoiceLabels: Record<TypedKind, string> = {
  Text: "Type text",
  Number: "Type a number",
  Boolean: "Choose true or false",
};

/** The kind of a typed value, which the field it's typed in shows. */
const getTypedKind = (value: RowValue): TypedKind =>
  typeof value === "number"
    ? "Number"
    : typeof value === "boolean"
      ? "Boolean"
      : "Text";

/**
 * The value saved to one of a person's attributes: a menu of the flow inputs and earlier steps' outputs that are text,
 * numbers or booleans, including those that may be missing, or once one is typed, a field of the kind picked to type.
 */
export const AttributeValuePicker = ({
  editor,
  flowDefinition,
  stepId,
  attribute,
  value,
  from,
  brokenProblem,
  invalid,
  hasDraftError,
  getItemName,
  propertyTitles,
  onPick,
  onType,
  onClear,
  onError,
  onSelectStart,
}: {
  editor: FlowEditor;
  flowDefinition: FlowDefinition<string>;
  stepId: string;
  attribute: string;
  /** The typed value, if the row has one. */
  value: RowValue | undefined;
  /** Where the value comes from, if it isn't typed. */
  from: RowSource | undefined;
  /** A problem with where the value comes from, shown in place of it. */
  brokenProblem: FlowDefinitionDiagnosticWithStepId | undefined;
  invalid: boolean;
  hasDraftError: boolean;
  getItemName: (forEachStepId: string) => string;
  propertyTitles?: ReadonlyMap<BaseUrl, string>;
  onPick: (from: RowSource) => void;
  onType: (value: RowValue) => void;
  /** Gives the value up, leaving the row without one. */
  onClear: () => void;
  /** Reports what's wrong with what's typed while it isn't a value. */
  onError: (error: string | undefined) => void;
  onSelectStart: () => void;
}) => {
  /* The kind being typed, from picking Type a value until the field is left with nothing typed. */
  const [typing, setTyping] = useState<TypedKind | null>(null);

  if (value !== undefined || typing !== null) {
    const stopTyping = () => {
      setTyping(null);
      onError(undefined);
    };

    return (
      <PropertyValueInput
        valueKind={{
          kind: value === undefined ? typing! : getTypedKind(value),
        }}
        value={hasDraftError ? undefined : value}
        label={attribute}
        autoFocus={typing !== null}
        invalid={invalid}
        onCommit={(typed) => {
          setTyping(null);
          onType(typed);
        }}
        onError={onError}
        onClear={() => {
          stopTyping();
          onClear();
        }}
        onLeaveEmpty={() => {
          if (value === undefined) {
            stopTyping();
          }
        }}
      />
    );
  }

  const target = personAttributeValueTarget;
  const { item, flowInputs, earlierSteps } = getSourceOptions({
    flowDefinition,
    stepId,
    target,
    getItemName,
    propertyTitles,
  });
  const forEachStepId = getForEachScope(flowDefinition.steps, stepId)?.at(-1);
  const pickedLabel =
    from &&
    getSourceLabel(
      flowDefinition,
      from,
      forEachStepId
        ? { stepId: forEachStepId, itemName: getItemName(forEachStepId) }
        : undefined,
      propertyTitles,
    );
  const options = [...(item ? [item] : []), ...flowInputs, ...earlierSteps];
  /* Only offered when no value fits, so only then worked out, as naming it reads the whole flow. */
  const newFlowInput =
    options.length === 0
      ? getNewFlowInput({
          flowDefinition,
          inputName: camelCase(attribute) || "value",
          target,
        })
      : null;

  return (
    <SourceMenu
      label={attribute}
      options={options}
      pickedKey={from && getSourceKey(from)}
      pickedLabel={pickedLabel}
      brokenReason={
        brokenProblem &&
        (goneSourceCodes.has(brokenProblem.code)
          ? `${pickedLabel} no longer exists`
          : brokenProblem.message)
      }
      invalid={invalid}
      newFlowInputLabel={
        newFlowInput &&
        `Add ${withArticle(getKindLabel(newFlowInput))} input on Start`
      }
      typeLabel={null}
      typeChoices={(["Text", "Number", "Boolean"] as const).map((kind) => ({
        id: `type-${kind}`,
        label: typeChoiceLabels[kind],
        icon: getKindIcon({ payloadKind: kind }),
        onType: () => setTyping(kind),
      }))}
      onPick={(option) => onPick(option.source)}
      onAddFlowInput={() => {
        if (!newFlowInput) {
          return;
        }

        editor.addFlowInput(newFlowInput);
        onPick({ kind: "flow-input", inputName: newFlowInput.name });
        onSelectStart();
      }}
      onType={() => setTyping("Text")}
      onClear={onClear}
    />
  );
};
