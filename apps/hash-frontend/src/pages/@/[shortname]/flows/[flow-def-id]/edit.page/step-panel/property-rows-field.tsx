import { useMemo, useState } from "react";

import { Button, Form, LoadingSpinner, Select } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import { isBuiltSource } from "@local/hash-isomorphic-utils/flows/built-sources";
import { createStepShapeResolver } from "@local/hash-isomorphic-utils/flows/step-shapes";

import { findStep } from "../shared/find-step";
import {
  getForEachScope,
  getSourceEntityTypes,
  useItemNames,
} from "../shared/item-name";
import { getKindIcon } from "../shared/value-display";
import { getPathInSource } from "./field-problems";
import { InputField } from "./input-field";
import { brokenSourceCodes } from "./input-sources";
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
import { AddFilterMenu, UnreadableCondition } from "./shared/condition-rows";
import { readEntityTypeIds, useEntityTypeItems } from "./shared/entity-types";
import { useConditionOntology } from "./shared/use-condition-ontology";
import { useRowKeys } from "./shared/use-row-keys";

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
const addButton = css({ alignSelf: "flex-start" });

const getIcon = ({ valueKind }: EntityProperty): IconName =>
  valueKind.kind === "Text" && valueKind.options
    ? "list"
    : getKindIcon({ payloadKind: valueKind.kind, array: false });

/** A saved row, or the one being added, which has no value yet. */
type ShownRow =
  | { saved: PropertyRow; property: SettableProperty | undefined }
  | { saved: undefined; property: SettableProperty };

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

  /* Picked under Add property, until its row has a value. */
  const [newProperty, setNewProperty] = useState<SettableProperty>();
  const [rowErrors, setRowErrors] = useState<Map<number, string>>(new Map());
  const { getRowKey, forgetRowKey } = useRowKeys();

  const ontology = useConditionOntology();
  const { latestEntityTypes } = useEntityTypeItems();
  const getItemName = useItemNames(flowDefinition);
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
          latestEntityTypes.map(({ schema }) => schema.$id),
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
   * every type's. These are at their latest versions, as the entity's own version isn't known until the step runs.
   */
  const sourceKey = (
    patches && givenTypeIds.length === 0
      ? getSourceEntityTypes(flowDefinition, stepId, stepInputs.entityId)
      : []
  ).join(" ");
  const sourceProperties = useMemo(
    () =>
      sourceKey === ""
        ? null
        : ontology &&
          latestEntityTypes &&
          getLatestSettableProperties(
            ontology,
            latestEntityTypes
              .filter(({ metadata }) =>
                sourceKey.split(" ").includes(metadata.recordId.baseUrl),
              )
              .map(({ schema }) => schema.$id),
          ),
    [sourceKey, ontology, latestEntityTypes],
  );
  const offeredProperties = givenProperties
    ? [...givenProperties.values()]
    : sourceProperties;

  /* The whole input connected to one value shows as any connected input does. */
  if (source && source.kind !== "constant" && !isBuiltSource(source)) {
    return <InputField {...props} />;
  }

  const label = patches ? "Changes" : "Properties";
  const getError = ({ code, message }: (typeof problems)[number]) =>
    code === "missingInput" ? "Required" : message;

  if (!allProperties) {
    return (
      <Form.Field layout="inline" label={label}>
        <LoadingSpinner size="sm" />
      </Form.Field>
    );
  }

  /* A row on a given type's property reads and shows as the kept version has it, any other as the latest. */
  const getProperty = (baseUrl: BaseUrl) =>
    givenProperties?.get(baseUrl) ?? allProperties.get(baseUrl);
  const getValueKind = (baseUrl: BaseUrl) => getProperty(baseUrl)?.valueKind;
  const form: PropertyRow[] | null = !source
    ? []
    : patches
      ? readPatchesForm(source, getValueKind)
      : readPropertiesForm(source, getValueKind);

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

  const rows: ShownRow[] = [
    ...form.map((row) => ({
      saved: row,
      property: getProperty(row.propertyBaseUrl),
    })),
    ...(newProperty ? [{ saved: undefined, property: newProperty }] : []),
  ];

  const setRowError = (index: number, error: string | undefined) =>
    setRowErrors((errors) => {
      const key = getRowKey(index);

      if (errors.get(key) === error) {
        return errors;
      }

      const next = new Map(errors);

      if (error === undefined) {
        next.delete(key);
      } else {
        next.set(key, error);
      }

      return next;
    });

  const commitRow = (index: number, row: PropertyRow) => {
    if (index === form.length) {
      setNewProperty(undefined);
      save([...form, row]);
    } else {
      save(form.with(index, row));
    }
  };

  /** Drops the row at `index`, or with `keepProperty`, only its value: its property is then the one being added. */
  const removeRow = (index: number, keepProperty?: SettableProperty) => {
    setRowError(index, undefined);
    forgetRowKey(index, rows.length);

    if (index < form.length) {
      save(form.toSpliced(index, 1));
    }

    if (keepProperty || index === form.length) {
      /* A property being added gives way to the kept one, with whatever was wrong with what was typed for it. */
      setRowError(form.length, undefined);
      setNewProperty(keepProperty);
    }
  };

  const forEachScope = getForEachScope(flowDefinition.steps, stepId) ?? [];

  const showsAdd = !newProperty;
  const firstShownIndex = rows.findIndex(({ property }) => property);
  const used = new Set(rows.map(({ property }) => property?.baseUrl));
  const options = (
    offeredProperties ?? (patches ? [...allProperties.values()] : [])
  )
    .filter(({ baseUrl }) => !used.has(baseUrl))
    .map((property) => ({ ...property, key: property.baseUrl }));

  return (
    <>
      {/* Problems with the whole input show under the add button, or under the first row when it isn't shown. */}
      {!showsAdd && firstShownIndex === -1 && fieldErrors.length > 0 && (
        <Form.Field layout="inline" label={label} errors={fieldErrors}>
          {null}
        </Form.Field>
      )}
      {rows.map(({ saved: row, property }, index) => {
        const key = getRowKey(index);

        if (!property) {
          return null;
        }

        const op: RowOp = row?.op === "remove" ? "remove" : "set";
        /* The graph rejects a property the given types don't have. */
        const notOnTypes =
          op === "set" &&
          givenProperties !== null &&
          !givenProperties.has(property.baseUrl);
        const rowProblems = problemRows.flatMap(({ problem, rowIndex }) =>
          rowIndex === index ? [problem] : [],
        );
        const brokenProblem = rowProblems.find(({ code }) =>
          brokenSourceCodes.has(code),
        );
        const setRow = row?.op === "set" ? row : undefined;
        /* The validator's problems with a value come first: this is the one it can't tell. */
        const kindError =
          setRow?.from && rowProblems.length === 0
            ? getSourceKindError(
                property.valueKind,
                shapes.getSourceShape(setRow.from, forEachScope),
              )
            : undefined;
        const errors = [
          ...(rowErrors.has(key) ? [rowErrors.get(key)!] : []),
          ...(notOnTypes ? ["Not on the entity's types"] : []),
          ...(kindError ? [kindError] : []),
          ...rowProblems
            .filter((problem) => problem !== brokenProblem)
            .map(getError),
        ];

        const shownErrors = [
          ...errors,
          ...(index === firstShownIndex && !showsAdd ? fieldErrors : []),
        ];

        const setValue = (next: { value: RowValue } | { from: RowSource }) =>
          commitRow(index, {
            propertyBaseUrl: property.baseUrl,
            op: "set",
            /* A value read back keeps its own data type. */
            dataTypeId: setRow?.dataTypeId ?? property.dataTypeId,
            ...next,
          });

        const valueInput = (
          <PropertyValuePicker
            /* A row that takes the place of the one being added doesn't take over what was being typed for it. */
            key={property.baseUrl}
            editor={editor}
            flowDefinition={flowDefinition}
            stepId={stepId}
            property={property}
            value={setRow?.value}
            from={setRow?.from}
            brokenProblem={brokenProblem}
            invalid={errors.length > 0}
            getItemName={getItemName}
            onPick={(from) => setValue({ from })}
            onType={(value) => setValue({ value })}
            onClear={() => removeRow(index, property)}
            onError={(error) => setRowError(index, error)}
            onSelectStart={onSelectStart}
          />
        );

        return (
          <Form.Field
            key={key}
            layout="inline"
            as="legend"
            label={property.title}
            errors={shownErrors.length > 0 ? shownErrors : undefined}
            labelActions={
              <Button
                variant="ghost"
                size="xs"
                iconName="close"
                aria-label={`Don't ${patches ? "change" : "set"} ${property.title}`}
                tooltip={patches ? "Don't change" : "Don't set"}
                onClick={() => removeRow(index)}
              />
            }
          >
            {patches ? (
              <div className={rowControl}>
                <Select<RowOp>
                  required
                  width="fitContent"
                  items={opItems}
                  value={op}
                  aria-label={`What to do with ${property.title}`}
                  onChange={(nextOp) => {
                    if (nextOp === "remove") {
                      setRowError(index, undefined);
                      commitRow(index, {
                        propertyBaseUrl: property.baseUrl,
                        op: "remove",
                      });
                    } else {
                      /* The removal is dropped, so a run before a value is given doesn't remove the property. */
                      removeRow(index, property);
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
          layout="inline"
          as="legend"
          label={rows.length === 0 ? label : ""}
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
            onPick={setNewProperty}
          />
        </Form.Field>
      )}
    </>
  );
};
