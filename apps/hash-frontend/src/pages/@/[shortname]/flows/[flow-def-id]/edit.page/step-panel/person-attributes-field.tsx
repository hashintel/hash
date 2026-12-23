import { useMemo, useState } from "react";

import { Button, Form, TextInput } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import { isBuiltSource } from "@local/hash-isomorphic-utils/flows/built-sources";
import { validatePersonAttributeName } from "@local/hash-isomorphic-utils/flows/person-attributes";
import { createStepShapeResolver } from "@local/hash-isomorphic-utils/flows/step-shapes";

import { getForEachScope, useItemNames } from "../shared/item-name";
import { useFlowPropertyTitles } from "../shared/picked-property";
import { getPathInSource } from "./field-problems";
import { InputField } from "./input-field";
import { brokenSourceCodes, getSkipNote } from "./input-sources";
import { AttributeValuePicker } from "./person-attributes-field/attribute-value-picker";
import { UnreadableCondition } from "./shared/condition-rows";

import type { RowSource, RowValue } from "./property-rows-field/property-form";
import type {
  StepInputSource,
  ValueSource,
} from "@local/hash-isomorphic-utils/flows/types";
import type { ComponentProps } from "react";

type AttributeRow = { attribute: string; from: ValueSource };

const label = "Attributes";

const addButton = css({ alignSelf: "flex-start" });

const isRowValue = (value: unknown): value is RowValue =>
  typeof value === "string" ||
  typeof value === "number" ||
  typeof value === "boolean";

const toConstant = (value: RowValue): ValueSource => ({
  kind: "constant",
  payload: {
    kind:
      typeof value === "number"
        ? "Number"
        : typeof value === "boolean"
          ? "Boolean"
          : "Text",
    value,
  },
});

/**
 * The rows a saved source shows: each attribute with where its value comes from. A fixed set of attributes reads as
 * rows of fixed values. `null` for a source the rows can't show.
 */
const readRows = (
  source: StepInputSource | undefined,
): AttributeRow[] | null => {
  if (!source) {
    return [];
  }

  if (source.kind === "person-attributes") {
    return source.values;
  }

  if (
    source.kind === "constant" &&
    source.payload.kind === "PersonAttributes" &&
    typeof source.payload.value === "object" &&
    source.payload.value !== null &&
    Object.values(source.payload.value).every(isRowValue)
  ) {
    return Object.entries(source.payload.value as Record<string, RowValue>).map(
      ([attribute, value]) => ({ attribute, from: toConstant(value) }),
    );
  }

  return null;
};

/**
 * Update person's attributes, one row per attribute: a name, and a value typed or taken from a flow input or an earlier
 * step. A value that may be missing, such as what a lookup found, is left out when it is, and the other rows are still
 * saved.
 */
export const PersonAttributesField = (
  props: ComponentProps<typeof InputField>,
) => {
  const {
    editor,
    flowDefinition,
    stepId,
    input,
    source,
    problems,
    onSelectStart,
  } = props;

  /* Names added that have no value yet, which aren't saved until they do. */
  const [draftNames, setDraftNames] = useState<string[]>([]);
  /* The name being typed for a new attribute, or `null` while none is. */
  const [newName, setNewName] = useState<string | null>(null);
  const [newNameError, setNewNameError] = useState<string>();
  /* What's wrong with a value being typed, by attribute. */
  const rowErrors = editor.getState().attributeErrorsByStep.get(stepId);

  const getItemName = useItemNames(flowDefinition);
  const propertyTitles = useFlowPropertyTitles(flowDefinition);
  const shapes = useMemo(
    () => createStepShapeResolver(flowDefinition),
    [flowDefinition],
  );

  /* The whole input connected to one value shows as any connected input does. */
  if (source && source.kind !== "constant" && !isBuiltSource(source)) {
    return <InputField {...props} />;
  }

  const getError = ({ code, message }: (typeof problems)[number]) =>
    code === "missingInput" ? "Required" : message;

  const saved = readRows(source);

  if (!saved) {
    return (
      <UnreadableCondition
        label={label}
        value={source?.kind === "constant" ? source.payload.value : source}
        note="These attributes weren't set here, so they can't be changed here. The step uses them as they are."
        resetLabel="Set new attributes"
        errors={problems.map(getError)}
        onReset={() => editor.setInputSource(stepId, input.name, null)}
      />
    );
  }

  /* A problem with one row's value shows on its row, the rest on the field. */
  const problemRows = problems.map((problem) => {
    const [section, index] = getPathInSource(problem);

    return {
      problem,
      rowIndex:
        section === "values" &&
        typeof index === "number" &&
        index < saved.length
          ? index
          : undefined,
    };
  });
  const fieldErrors = problemRows
    .filter(({ rowIndex }) => rowIndex === undefined)
    .map(({ problem }) => getError(problem));

  const save = (rows: AttributeRow[]) =>
    editor.setInputSource(
      stepId,
      input.name,
      rows.length === 0 ? null : { kind: "person-attributes", values: rows },
    );

  const setRowError = (attribute: string, error: string | undefined) =>
    editor.setAttributeError(stepId, attribute, error);

  const removeDraft = (attribute: string) =>
    setDraftNames((drafts) => drafts.filter((draft) => draft !== attribute));

  const rows = [
    ...saved,
    ...Array.from(new Set([...draftNames, ...(rowErrors?.keys() ?? [])]))
      .filter((name) => !saved.some(({ attribute }) => attribute === name))
      .map((attribute) => ({ attribute, from: undefined })),
  ];

  const commitRow = (index: number, row: AttributeRow) => {
    if (index >= saved.length) {
      removeDraft(row.attribute);
      save([...saved, row]);
    } else {
      save(saved.with(index, row));
    }
  };

  const removeRow = (index: number, attribute: string) => {
    setRowError(attribute, undefined);
    if (index >= saved.length) {
      removeDraft(attribute);
    } else {
      save(saved.toSpliced(index, 1));
    }
  };

  /* The row stays, without a value, until one is given or it's removed. */
  const clearRowValue = (index: number, attribute: string) => {
    removeRow(index, attribute);
    setDraftNames((drafts) =>
      drafts.includes(attribute) ? drafts : [...drafts, attribute],
    );
  };

  const commitNewName = () => {
    const name = (newName ?? "").trim();

    if (name === "") {
      setNewName(null);
      setNewNameError(undefined);
      return;
    }

    const error =
      validatePersonAttributeName(name) ??
      (rows.some(({ attribute }) => attribute === name)
        ? `"${name}" is already saved here.`
        : undefined);

    setNewNameError(error);

    if (!error) {
      setNewName(null);
      setDraftNames((drafts) => [...drafts, name]);
    }
  };

  const forEachScope = getForEachScope(flowDefinition.steps, stepId) ?? [];
  const addErrors = [...(newNameError ? [newNameError] : []), ...fieldErrors];

  return (
    <>
      {rows.map(({ attribute, from }, index) => {
        const rowProblems = problemRows.flatMap(({ problem, rowIndex }) =>
          rowIndex === index ? [problem] : [],
        );
        const brokenProblem = rowProblems.find(({ code }) =>
          brokenSourceCodes.has(code),
        );
        const rowError = rowErrors?.get(attribute);
        const errors = [
          ...(rowError ? [rowError] : []),
          ...rowProblems
            .filter((problem) => problem !== brokenProblem)
            .map(getError),
        ];

        const typed =
          from?.kind === "constant" && isRowValue(from.payload.value)
            ? from.payload.value
            : undefined;
        const picked = from && from.kind !== "constant" ? from : undefined;
        const mayBeMissing =
          picked !== undefined &&
          shapes.getSourceShape(picked, forEachScope)?.required === false;

        return (
          <Form.Field
            size="sm"
            key={attribute}
            layout="inline"
            as="legend"
            label={attribute}
            errors={errors.length > 0 ? errors : undefined}
            descriptionBottom={
              getSkipNote(picked) ??
              (mayBeMissing
                ? "Left out if it's missing"
                : /* A typed number or boolean reads like text in its field, so the row says what it's saved as. */
                  typeof typed === "number"
                  ? "Saved as a number"
                  : typeof typed === "boolean"
                    ? "Saved as true or false"
                    : undefined)
            }
            labelActions={
              <Button
                variant="ghost"
                size="xs"
                iconName="close"
                aria-label={`Don't save ${attribute}`}
                tooltip="Don't save"
                onClick={() => removeRow(index, attribute)}
              />
            }
          >
            <AttributeValuePicker
              editor={editor}
              flowDefinition={flowDefinition}
              stepId={stepId}
              attribute={attribute}
              value={typed}
              from={picked}
              brokenProblem={brokenProblem}
              hasDraftError={rowError !== undefined}
              invalid={errors.length > 0}
              getItemName={getItemName}
              propertyTitles={propertyTitles}
              onPick={(next: RowSource) => {
                setRowError(attribute, undefined);
                commitRow(index, { attribute, from: next });
              }}
              onType={(value) => {
                setRowError(attribute, undefined);
                commitRow(index, { attribute, from: toConstant(value) });
              }}
              onClear={() => clearRowValue(index, attribute)}
              onError={(message) => setRowError(attribute, message)}
              onSelectStart={onSelectStart}
            />
          </Form.Field>
        );
      })}
      <Form.Field
        size="sm"
        layout="inline"
        as="legend"
        label={rows.length === 0 ? label : ""}
        errors={addErrors.length > 0 ? addErrors : undefined}
      >
        {newName === null ? (
          <Button
            variant="ghost"
            size="sm"
            iconName="plus"
            className={addButton}
            onClick={() => setNewName("")}
          >
            Add attribute
          </Button>
        ) : (
          <TextInput
            size="sm"
            autoFocus
            value={newName}
            placeholder="Attribute name, e.g. title"
            invalid={newNameError !== undefined}
            aria-label="New attribute's name"
            onChange={(text) => {
              setNewName(text);
              setNewNameError(undefined);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                commitNewName();
              } else if (event.key === "Escape") {
                setNewName(null);
                setNewNameError(undefined);
              }
            }}
            onBlur={commitNewName}
          />
        )}
      </Form.Field>
    </>
  );
};
