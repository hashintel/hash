import { Typography } from "@mui/material";
import { useMemo, useState } from "react";

import { Button, Form, LoadingSpinner, Select } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import { isBuiltSource } from "@local/hash-isomorphic-utils/flows/built-sources";
import { createStepShapeResolver } from "@local/hash-isomorphic-utils/flows/step-shapes";

import { useLatestEntityTypesOptional } from "../../../../../../../shared/entity-types-context/hooks";
import { isTypeArchived } from "../../../../../../../shared/is-archived";
import { findStep } from "../shared/find-step";
import {
  getForEachScope,
  getSourceEntityTypes,
  useItemNames,
} from "../shared/item-name";
import { useFlowPropertyTitles } from "../shared/picked-property";
import { getKindIcon } from "../shared/value-display";
import { getPathInSource } from "./field-problems";
import { InputField } from "./input-field";
import { brokenSourceCodes, getSkipNote } from "./input-sources";
import {
  getProblemRowIndex,
  getSourceKindError,
  readPatchesForm,
  readPropertiesForm,
  toPatchesSource,
  toPropertiesSource,
} from "./property-rows-field/property-form";
import { PropertyValuePicker } from "./property-rows-field/property-value-picker";
import {
  getLatestSettableProperties,
  getSettableProperties,
} from "./property-rows-field/settable-properties";
import { addButton } from "./shared/add-button";
import { isValueOfKind } from "./shared/condition-properties";
import { AddFilterMenu, UnreadableCondition } from "./shared/condition-rows";
import { readEntityTypeIds } from "./shared/entity-types";
import { useConditionOntology } from "./shared/use-condition-ontology";

import type {
  PropertyRow,
  RowSource,
  RowValue,
  SetRow,
} from "./property-rows-field/property-form";
import type { SettableProperty } from "./property-rows-field/settable-properties";
import type { EntityProperty } from "./shared/condition-properties";
import type { BaseUrl } from "@blockprotocol/type-system";
import type { IconName } from "@hashintel/ds-components";
import type { ComponentProps } from "react";

type RowOp = PropertyRow["op"];
type RowError = { inputKey: string; message: string };

const getValueInputKey = (property: SettableProperty) =>
  `${property.dataTypeId}/${property.valueKind.kind}`;

const opItems: { value: RowOp; text: string }[] = [
  { value: "set", text: "Set to" },
  { value: "remove", text: "Remove" },
];

/* The value goes under what's done with the property: beside it, there's no room to read where a value comes from. */
const rowControl = css({
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  gap: "2",
  width: "full",
  minWidth: "0",
});
const valueBox = css({ width: "full", minWidth: "0" });

const getIcon = ({ valueKind }: EntityProperty): IconName =>
  valueKind.kind === "Text" && valueKind.options
    ? "list"
    : getKindIcon({ payloadKind: valueKind.kind });

/**
 * Create entity's properties and Update entity's changes, one row per property: a value, typed or taken from a flow
 * input or an earlier step, or on Update entity, a removal. Saved values the rows can't show are read-only. Lists and
 * properties of several data types aren't offered.
 */
export const PropertyRowsField = (props: ComponentProps<typeof InputField>) => {
  const {
    editor,
    flowDefinition,
    stepId,
    input,
    source,
    problems,
    onSelectStart,
  } = props;

  const patches =
    "oneOfPayloadKinds" in input &&
    input.oneOfPayloadKinds.includes("PropertyPatch");

  const [draftProperties, setDraftProperties] = useState<BaseUrl[]>([]);
  const [rowErrors, setRowErrors] = useState(new Map<BaseUrl, RowError>());

  const ontology = useConditionOntology();
  const { latestEntityTypes } = useLatestEntityTypesOptional({
    includeArchived: true,
  });
  const getItemName = useItemNames(flowDefinition);
  const propertyTitles = useFlowPropertyTitles(flowDefinition);
  const shapes = useMemo(
    () => createStepShapeResolver(flowDefinition),
    [flowDefinition],
  );

  const allProperties = useMemo(
    () =>
      ontology &&
      latestEntityTypes &&
      new Map(
        getLatestSettableProperties(
          ontology,
          latestEntityTypes
            .filter((type) => !isTypeArchived(type))
            .map(({ schema }) => schema.$id),
        ).map((property) => [property.baseUrl, property]),
      ),
    [ontology, latestEntityTypes],
  );

  const step = findStep(flowDefinition.steps, stepId)?.step;
  const stepInputs = step?.kind === "action" ? step.inputs : {};
  const typesSource = stepInputs.entityTypeIds;
  const givenTypeIds = useMemo(
    () =>
      (typesSource?.kind === "constant"
        ? readEntityTypeIds(typesSource.payload.value)
        : null) ?? [],
    [typesSource],
  );

  /* By base URL, the properties of the types the entity is given, at exactly the versions the step keeps. */
  const givenProperties = useMemo(
    () =>
      ontology && givenTypeIds.length > 0
        ? new Map(
            getSettableProperties(ontology, givenTypeIds).map((property) => [
              property.baseUrl,
              property,
            ]),
          )
        : null,
    [ontology, givenTypeIds],
  );

  /*
   * Without given types, Update entity offers the properties of the types the query its entity comes from finds, else
   * every type's. These are at their latest versions, as the entity's own version isn't known until the step runs, when
   * Update entity sets each value's data type to the one the entity's own types allow.
   */
  const sourceKey = (
    patches && givenTypeIds.length === 0
      ? getSourceEntityTypes(flowDefinition, stepId, stepInputs.entityId)
      : []
  ).join(" ");
  const sourceProperties = useMemo(() => {
    if (!sourceKey || !ontology || !latestEntityTypes) {
      return null;
    }

    const sourceBaseUrls = new Set(sourceKey.split(" "));
    const sourceTypeIds = latestEntityTypes
      .filter(({ metadata }) => sourceBaseUrls.has(metadata.recordId.baseUrl))
      .map(({ schema }) => schema.$id);

    return new Map(
      getLatestSettableProperties(ontology, sourceTypeIds).map((property) => [
        property.baseUrl,
        property,
      ]),
    );
  }, [sourceKey, ontology, latestEntityTypes]);
  const offeredProperties = givenProperties ?? sourceProperties;

  /* The whole input connected to one value shows as any connected input does. */
  if (source && source.kind !== "constant" && !isBuiltSource(source)) {
    return <InputField {...props} />;
  }

  const label = patches ? "Changes" : "Properties";
  const getError = ({ code, message }: (typeof problems)[number]) =>
    code === "missingInput" ? "Required" : message;

  if (!allProperties) {
    return (
      <Form.Field
        size="sm"
        layout="inline"
        label={label}
        required={input.required}
      >
        <LoadingSpinner size="sm" />
      </Form.Field>
    );
  }

  const getProperty = (baseUrl: BaseUrl) =>
    offeredProperties?.get(baseUrl) ?? allProperties.get(baseUrl);
  const currentErrors = Array.from(rowErrors).filter(([baseUrl, error]) => {
    const property = getProperty(baseUrl);
    return property && getValueInputKey(property) === error.inputKey;
  });

  if (currentErrors.length !== rowErrors.size) {
    setRowErrors(new Map(currentErrors));
  }

  const form: PropertyRow[] | null = !source
    ? []
    : patches
      ? readPatchesForm(source)
      : readPropertiesForm(source);

  if (!form) {
    return (
      <UnreadableCondition
        label={label}
        value={source?.kind === "constant" ? source.payload.value : source}
        note={`${patches ? "These changes weren't" : "These properties weren't"} made here, so they can't be changed here. The step uses them as they are.`}
        resetLabel={patches ? "Make new changes" : "Set new properties"}
        errors={problems.map(getError)}
        onReset={() => editor.setInputSource(stepId, input.name, null)}
      />
    );
  }

  /* A problem with one row's value shows on its row, the rest on the field. */
  const problemRows = problems.map((problem) => ({
    problem,
    rowIndex: getProblemRowIndex(getPathInSource(problem), form),
  }));
  const fieldErrors = problemRows
    .filter(({ rowIndex }) => rowIndex === undefined)
    .map(({ problem }) => getError(problem));

  const save = (rows: PropertyRow[]) =>
    editor.setInputSource(
      stepId,
      input.name,
      patches
        ? toPatchesSource(rows)
        : /* Create entity only sets properties. */
          toPropertiesSource(
            rows.filter((row): row is SetRow => row.op === "set"),
          ),
    );

  const rows = [
    ...form.map((row) => ({ baseUrl: row.propertyBaseUrl, row })),
    ...draftProperties.map((baseUrl) => ({ baseUrl, row: undefined })),
  ];

  const setRowError = (baseUrl: BaseUrl, error: RowError | undefined) =>
    setRowErrors((errors) => {
      const previous = errors.get(baseUrl);
      if (
        previous?.inputKey === error?.inputKey &&
        previous?.message === error?.message
      ) {
        return errors;
      }

      const next = new Map(errors);
      if (error === undefined) {
        next.delete(baseUrl);
      } else {
        next.set(baseUrl, error);
      }
      return next;
    });

  const removeDraft = (baseUrl: BaseUrl) =>
    setDraftProperties((drafts) => drafts.filter((draft) => draft !== baseUrl));

  const commitRow = (index: number, row: PropertyRow) => {
    if (index >= form.length) {
      removeDraft(row.propertyBaseUrl);
      save([...form, row]);
    } else {
      save(form.with(index, row));
    }
  };

  const removeRow = (index: number, baseUrl: BaseUrl) => {
    setRowError(baseUrl, undefined);
    if (index >= form.length) {
      removeDraft(baseUrl);
    } else {
      save(form.toSpliced(index, 1));
    }
  };

  const clearRowValue = (index: number, baseUrl: BaseUrl) => {
    removeRow(index, baseUrl);
    setDraftProperties((drafts) =>
      drafts.includes(baseUrl) ? drafts : [...drafts, baseUrl],
    );
  };

  const forEachScope = getForEachScope(flowDefinition.steps, stepId) ?? [];

  const showsAdd = draftProperties.length === 0;
  const used = new Set(rows.map(({ baseUrl }) => baseUrl));
  const options = (
    offeredProperties
      ? [...offeredProperties.values()]
      : patches
        ? [...allProperties.values()]
        : []
  )
    .filter(({ baseUrl }) => !used.has(baseUrl))
    .map((property) => ({ ...property, key: property.baseUrl }));

  return (
    <>
      {rows.map(({ row, baseUrl }, index) => {
        const property = getProperty(baseUrl);
        const title = property?.title ?? baseUrl;
        const op: RowOp = row?.op === "remove" ? "remove" : "set";
        const notOnTypes =
          op === "set" &&
          givenProperties !== null &&
          !givenProperties.has(baseUrl);
        const rowProblems = problemRows.flatMap(({ problem, rowIndex }) =>
          rowIndex === index ? [problem] : [],
        );
        const brokenProblem = rowProblems.find(({ code }) =>
          brokenSourceCodes.has(code),
        );
        const setRow = row?.op === "set" ? row : undefined;
        const valueMismatch =
          property &&
          setRow &&
          ((setRow.value !== undefined &&
            !isValueOfKind(property.valueKind, setRow.value)) ||
            (givenProperties?.has(baseUrl) &&
              property.dataTypeId !== setRow.dataTypeId));
        const kindError =
          property && setRow?.from && rowProblems.length === 0
            ? getSourceKindError(
                property.valueKind,
                shapes.getSourceShape(setRow.from, forEachScope),
              )
            : undefined;
        const rowError = rowErrors.get(baseUrl)?.message;
        const errors = [
          ...(rowError ? [rowError] : []),
          ...(notOnTypes ? ["Not on the entity's types"] : []),
          ...(!property && !notOnTypes
            ? ["This property is unavailable. Remove this row."]
            : []),
          ...(valueMismatch ? ["Enter a new value for this property"] : []),
          ...(kindError ? [kindError] : []),
          ...rowProblems
            .filter((problem) => !property || problem !== brokenProblem)
            .map(getError),
        ];

        const shownErrors = [
          ...errors,
          ...(index === 0 && !showsAdd ? fieldErrors : []),
        ];

        const setValue = (next: { value: RowValue } | { from: RowSource }) => {
          if (!property) {
            return;
          }
          setRowError(baseUrl, undefined);
          commitRow(index, {
            propertyBaseUrl: baseUrl,
            op: "set",
            dataTypeId: valueMismatch
              ? property.dataTypeId
              : (setRow?.dataTypeId ?? property.dataTypeId),
            ...next,
          });
        };

        const valueInput = (
          <>
            {setRow?.value !== undefined && (!property || valueMismatch) && (
              <Typography component="span" variant="inherit">
                {String(setRow.value)}
              </Typography>
            )}
            {property && (
              <PropertyValuePicker
                key={getValueInputKey(property)}
                editor={editor}
                flowDefinition={flowDefinition}
                stepId={stepId}
                property={property}
                value={valueMismatch ? undefined : setRow?.value}
                from={setRow?.from}
                brokenProblem={brokenProblem}
                invalid={errors.length > 0}
                getItemName={getItemName}
                propertyTitles={propertyTitles}
                onPick={(from) => setValue({ from })}
                onType={(value) => setValue({ value })}
                onClear={() => clearRowValue(index, baseUrl)}
                onError={(message) =>
                  setRowError(
                    baseUrl,
                    message === undefined
                      ? undefined
                      : { inputKey: getValueInputKey(property), message },
                  )
                }
                onSelectStart={onSelectStart}
              />
            )}
          </>
        );

        return (
          <Form.Field
            size="sm"
            key={baseUrl}
            layout="inline"
            as="legend"
            label={title}
            errors={shownErrors.length > 0 ? shownErrors : undefined}
            descriptionBottom={getSkipNote(setRow?.from)}
            labelActions={
              <Button
                variant="ghost"
                size="xs"
                iconName="close"
                aria-label={`Don't ${patches ? "change" : "set"} ${title}`}
                tooltip={patches ? "Don't change" : "Don't set"}
                onClick={() => removeRow(index, baseUrl)}
              />
            }
          >
            {patches ? (
              <div className={rowControl}>
                <Select<RowOp>
                  size="sm"
                  required
                  disabled={!property}
                  width="fitContent"
                  items={opItems}
                  value={op}
                  aria-label={`What to do with ${title}`}
                  onChange={(nextOp) => {
                    if (nextOp === "remove") {
                      setRowError(baseUrl, undefined);
                      commitRow(index, {
                        propertyBaseUrl: baseUrl,
                        op: "remove",
                      });
                    } else {
                      /* The removal is dropped, so a run before a value is given doesn't remove the property. */
                      clearRowValue(index, baseUrl);
                    }
                  }}
                />
                {op === "set" && <div className={valueBox}>{valueInput}</div>}
              </div>
            ) : (
              valueInput
            )}
          </Form.Field>
        );
      })}
      {showsAdd && (
        <Form.Field
          size="sm"
          layout="inline"
          as="legend"
          label={rows.length === 0 ? label : ""}
          required={input.required && rows.length === 0}
          errors={fieldErrors.length > 0 ? fieldErrors : undefined}
        >
          <AddFilterMenu
            options={options}
            getIcon={getIcon}
            emptyText={
              offeredProperties || patches
                ? "No more properties can be set here"
                : "Choose the entity type first"
            }
            trigger={
              <Button
                variant="ghost"
                size="sm"
                iconName="plus"
                className={addButton}
              >
                Add property
              </Button>
            }
            onPick={({ baseUrl }) => setDraftProperties([baseUrl])}
          />
        </Form.Field>
      )}
    </>
  );
};
