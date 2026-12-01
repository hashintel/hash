import { Typography } from "@mui/material";
import { useMemo, useState } from "react";

import { Button, Form, LoadingSpinner, Select } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { useLatestEntityTypesOptional } from "../../../../../../../shared/entity-types-context/hooks";
import { isTypeArchived } from "../../../../../../../shared/is-archived";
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
import { isValueOfKind } from "./shared/condition-properties";
import { AddFilterMenu, UnreadableCondition } from "./shared/condition-rows";
import { readEntityTypeIds } from "./shared/entity-types";
import { useConditionOntology } from "./shared/use-condition-ontology";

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
type RowError = { inputKey: string; message: string };

const getValueInputKey = (property: SettableProperty) =>
  `${property.dataTypeId}/${property.valueKind.kind}`;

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

  const [draftProperties, setDraftProperties] = useState<BaseUrl[]>([]);
  const [rowErrors, setRowErrors] = useState(new Map<BaseUrl, RowError>());

  const ontology = useConditionOntology();
  const { latestEntityTypes } = useLatestEntityTypesOptional({
    includeArchived: true,
  });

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
   * every type's. These are at their latest versions, as the entity's own version isn't known until the step runs.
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

  const getProperty = (baseUrl: BaseUrl) =>
    offeredProperties?.get(baseUrl) ?? allProperties.get(baseUrl);
  const currentErrors = Array.from(rowErrors).filter(([baseUrl, error]) => {
    const property = getProperty(baseUrl);
    return property && getValueInputKey(property) === error.inputKey;
  });

  if (currentErrors.length !== rowErrors.size) {
    setRowErrors(new Map(currentErrors));
  }

  const saved = source?.payload.value;
  const form: PropertyRow[] | null = !source
    ? []
    : source.payload.kind !== payloadKind
      ? null
      : patches
        ? readPatchesForm(saved)
        : readPropertiesForm(saved);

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
        const setRow = row?.op === "set" ? row : undefined;
        const notOnTypes =
          op === "set" &&
          givenProperties !== null &&
          !givenProperties.has(baseUrl);
        const valueMismatch =
          property &&
          setRow &&
          (!isValueOfKind(property.valueKind, setRow.value) ||
            (givenProperties?.has(baseUrl) &&
              property.dataTypeId !== setRow.dataTypeId));
        const rowError = rowErrors.get(baseUrl)?.message;
        const errors = [
          ...(rowError ? [rowError] : []),
          ...(notOnTypes ? ["Not on the entity's types"] : []),
          ...(!property && !notOnTypes
            ? ["This property is unavailable. Remove this row."]
            : []),
          ...(valueMismatch ? ["Enter a new value for this property"] : []),
        ];

        const shownErrors = [
          ...errors,
          ...(index === 0 && !showsAdd ? fieldErrors : []),
        ];

        const valueInput = (
          <>
            {setRow && (!property || valueMismatch) && (
              <Typography component="span" variant="inherit">
                {String(setRow.value)}
              </Typography>
            )}
            {property && (
              <PropertyValueInput
                key={getValueInputKey(property)}
                valueKind={property.valueKind}
                value={valueMismatch ? undefined : setRow?.value}
                label={title}
                autoFocus={row === undefined}
                invalid={errors.length > 0}
                onCommit={(value: RowValue) =>
                  commitRow(index, {
                    propertyBaseUrl: baseUrl,
                    op: "set",
                    value,
                    dataTypeId: valueMismatch
                      ? property.dataTypeId
                      : (setRow?.dataTypeId ?? property.dataTypeId),
                  })
                }
                onError={(message) =>
                  setRowError(
                    baseUrl,
                    message === undefined
                      ? undefined
                      : { inputKey: getValueInputKey(property), message },
                  )
                }
              />
            )}
          </>
        );

        return (
          <Form.Field
            key={baseUrl}
            layout="inline"
            as="legend"
            label={title}
            errors={shownErrors.length > 0 ? shownErrors : undefined}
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
                  required
                  disabled={!property}
                  width="fitContent"
                  items={opItems}
                  value={op}
                  aria-label={`What to do with ${title}`}
                  className={opSelect}
                  onChange={(nextOp) => {
                    if (nextOp === "remove") {
                      setRowError(baseUrl, undefined);
                      commitRow(index, {
                        propertyBaseUrl: baseUrl,
                        op: "remove",
                      });
                    } else {
                      /* The removal is dropped, so a run before a value is typed doesn't remove the property. */
                      removeRow(index, baseUrl);
                      setDraftProperties((drafts) => [...drafts, baseUrl]);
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
            onPick={({ baseUrl }) => setDraftProperties([baseUrl])}
          />
        </Form.Field>
      )}
    </>
  );
};
