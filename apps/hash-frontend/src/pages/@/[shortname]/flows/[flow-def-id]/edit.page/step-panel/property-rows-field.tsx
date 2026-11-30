import { useMemo, useState } from "react";

import { Button, Form, LoadingSpinner, Select } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { findStep } from "../shared/find-step";
import { getSourceEntityTypes } from "../shared/item-name";
import { getKindIcon } from "../shared/value-display";
import { InputField } from "./input-field";
import {
  readPatchesForm,
  readPropertiesForm,
  toPropertiesWithMetadata,
  toPropertyPatches,
} from "./property-rows-field/property-form";
import { PropertyValueInput } from "./property-rows-field/property-value-input";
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

const rowControl = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  width: "full",
  minWidth: "0",
});
const opSelect = css({ flexShrink: "0" });
const valueBox = css({ flex: "1", minWidth: "0" });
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
 * Create entity's properties and Update entity's changes, one row per property: a value, or on Update entity, a
 * removal. Saved values the rows can't show are read-only. Lists and properties of several data types aren't offered.
 */
export const PropertyRowsField = (props: ComponentProps<typeof InputField>) => {
  const { editor, flowDefinition, stepId, input, source, problems } = props;

  const patches =
    "oneOfPayloadKinds" in input &&
    input.oneOfPayloadKinds.includes("PropertyPatch");
  const payloadKind = patches ? "PropertyPatch" : "PropertyObjectWithMetadata";

  /* Picked under Add property, until its row has a value. */
  const [newProperty, setNewProperty] = useState<SettableProperty>();
  const [rowErrors, setRowErrors] = useState<Map<number, string>>(new Map());
  const { getRowKey, forgetRowKey } = useRowKeys();

  const ontology = useConditionOntology();
  const { latestEntityTypes } = useEntityTypeItems();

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

  if (source && source.kind !== "constant") {
    return <InputField {...props} />;
  }

  const label = patches ? "Changes" : "Properties";
  const fieldErrors = problems.map(({ code, message }) =>
    code === "missingInput" ? "Required" : message,
  );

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
  const saved = source?.payload.value;
  const form: PropertyRow[] | null = !source
    ? []
    : source.payload.kind !== payloadKind
      ? null
      : patches
        ? readPatchesForm(saved, getValueKind)
        : readPropertiesForm(saved, getValueKind);

  if (!form) {
    return (
      <UnreadableCondition
        label={label}
        value={saved}
        note={`${patches ? "These changes weren't" : "These properties weren't"} made here, so they can't be changed here. The step uses them as they are.`}
        resetLabel={patches ? "Make new changes" : "Set new properties"}
        errors={fieldErrors}
        onReset={() => editor.setInputSource(stepId, input.name, null)}
      />
    );
  }

  const save = (rows: PropertyRow[]) =>
    editor.setInputSource(stepId, input.name, {
      kind: "constant",
      payload: patches
        ? { kind: "PropertyPatch", value: toPropertyPatches(rows) }
        : {
            kind: "PropertyObjectWithMetadata",
            /* Create entity only sets properties. */
            value: toPropertiesWithMetadata(
              rows.filter((row): row is SetRow => row.op === "set"),
            ),
          },
    });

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

  const removeRow = (index: number) => {
    setRowError(index, undefined);
    forgetRowKey(index, rows.length);

    if (index === form.length) {
      setNewProperty(undefined);
    } else {
      save(form.toSpliced(index, 1));
    }
  };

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
        const errors = [
          ...(rowErrors.has(key) ? [rowErrors.get(key)!] : []),
          ...(notOnTypes ? ["Not on the entity's types"] : []),
        ];

        const shownErrors = [
          ...errors,
          ...(index === firstShownIndex && !showsAdd ? fieldErrors : []),
        ];

        const value = row?.op === "set" ? row.value : undefined;
        const setValue = (next: RowValue) =>
          commitRow(index, {
            propertyBaseUrl: property.baseUrl,
            op: "set",
            value: next,
            /* A value read back keeps its own data type. */
            dataTypeId:
              row?.op === "set" ? row.dataTypeId : property.dataTypeId,
          });

        const valueInput = (
          <PropertyValueInput
            valueKind={property.valueKind}
            value={value}
            label={property.title}
            autoFocus={row === undefined}
            invalid={errors.length > 0}
            onCommit={setValue}
            onError={(error) => setRowError(index, error)}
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
                  className={opSelect}
                  onChange={(nextOp) => {
                    if (nextOp === "remove") {
                      setRowError(index, undefined);
                      commitRow(index, {
                        propertyBaseUrl: property.baseUrl,
                        op: "remove",
                      });
                    } else {
                      /* The removal is dropped, so a run before a value is typed doesn't remove the property. */
                      removeRow(index);
                      setNewProperty(property);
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
