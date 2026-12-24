import { useMemo, useState } from "react";

import {
  Button,
  Form,
  Icon,
  LoadingSpinner,
  Menu,
  SelectableListSearch,
} from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";
import { getTypeArgument } from "@local/hash-isomorphic-utils/flows/types";

import { useLatestEntityTypesOptional } from "../../../../../../../shared/entity-types-context/hooks";
import { isTypeArchived } from "../../../../../../../shared/is-archived";
import { findStep } from "../shared/find-step";
import { getSourceEntityTypes } from "../shared/item-name";
import { getNameLabel } from "../shared/name-label";
import { getPickedProperty, usePropertyTitle } from "../shared/picked-property";
import { getKindIcon } from "../shared/value-display";
import { InputField } from "./input-field";
import { getReadableEntityProperties } from "./shared/condition-properties";
import { useConditionOntology } from "./shared/use-condition-ontology";

import type { EntityProperty } from "./shared/condition-properties";
import type { BaseUrl } from "@blockprotocol/type-system";
import type { ItemOrGroup, MenuItem } from "@hashintel/ds-components";
import type { PayloadKind } from "@local/hash-isomorphic-utils/flows/types";
import type { ComponentProps } from "react";

/* The Button only fills the row; what's inside it is laid out by these, as in the value menu. */
const trigger = css({ width: "full" });
const triggerContent = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  width: "full",
});
const triggerValue = css({
  display: "flex",
  alignItems: "center",
  gap: "1.5",
  flex: "1",
  minWidth: "0",
  textAlign: "left",
});
const triggerType = css({ flexShrink: "0" });
const triggerSeparator = css({ flexShrink: "0", color: "fg.muted" });
const triggerIcon = css({ flexShrink: "0", color: "fg.subtle" });
const triggerName = css({ minWidth: "0", truncate: true });
const placeholder = css({ color: "fg.muted" });

const anyTypeLabel = "Any entity type";

/** The properties of one of the entity's types, or of every type (`id: null`, `type: null`) when the entity's isn't known. */
type PropertyGroup = {
  id: BaseUrl | null;
  type: string | null;
  properties: EntityProperty[];
};

/**
 * An input that takes an entity property, such as Read entity's: one searchable menu of the properties of the entity
 * the step reads, under its type. Picking one also gives the step's type parameter the kind of the property's value,
 * so only properties of a kind it allows are listed: one text, number, true or false, or date.
 */
export const EntityPropertyField = (
  props: ComponentProps<typeof InputField>,
) => {
  const {
    editor,
    flowDefinition,
    stepId,
    input,
    actionDefinition,
    source,
    problems,
  } = props;
  const [query, setQuery] = useState("");
  const ontology = useConditionOntology();
  /* A Find entities query can still name a type that has since been archived. */
  const { latestEntityTypes } = useLatestEntityTypesOptional({
    includeArchived: true,
  });

  const step = findStep(flowDefinition.steps, stepId)?.step;
  const entityInput = actionDefinition.inputs.find(
    (candidate) =>
      "oneOfPayloadKinds" in candidate &&
      candidate.oneOfPayloadKinds.includes("EntityId"),
  );
  const entitySource =
    step?.kind === "action" && entityInput
      ? step.inputs[entityInput.name]
      : undefined;
  const [typeParameter, allowedKinds] = Object.entries(
    actionDefinition.typeParameters ?? {},
  )[0] ?? [undefined, undefined];

  const sourceTypeKey = getSourceEntityTypes(
    flowDefinition,
    stepId,
    entitySource,
  ).join(" ");
  const groups = useMemo((): PropertyGroup[] | null => {
    if (!ontology || !latestEntityTypes) {
      return null;
    }

    const sourceTypeUrls =
      sourceTypeKey === "" ? null : new Set(sourceTypeKey.split(" "));
    const sourceTypes = sourceTypeUrls
      ? latestEntityTypes.filter(({ metadata }) =>
          sourceTypeUrls.has(metadata.recordId.baseUrl),
        )
      : [];

    return sourceTypes.length > 0
      ? sourceTypes.map(({ metadata, schema }) => ({
          id: metadata.recordId.baseUrl,
          type: schema.title,
          properties: getReadableEntityProperties(
            ontology,
            [schema.$id],
            allowedKinds,
          ),
        }))
      : [
          {
            id: null,
            type: null,
            properties: getReadableEntityProperties(
              ontology,
              latestEntityTypes
                .filter((type) => !isTypeArchived(type))
                .map(({ schema }) => schema.$id),
              allowedKinds,
            ),
          },
        ];
  }, [ontology, latestEntityTypes, sourceTypeKey, allowedKinds]);

  const picked = getPickedProperty(source);
  const pickedTitle = usePropertyTitle(picked);

  if (source && (source.kind !== "constant" || picked === null)) {
    return <InputField {...props} />;
  }

  const label = getNameLabel(input.name);

  if (!groups) {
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

  /* The property's kind is the type argument picking it gave the step. */
  const pickedKind: PayloadKind | null =
    step?.kind === "action" && typeParameter !== undefined
      ? getTypeArgument(
          actionDefinition.typeParameters,
          step.typeArguments,
          typeParameter,
        )
      : null;
  const pickedGroup = groups.find(({ properties }) =>
    properties.some(({ baseUrl }) => baseUrl === picked),
  );
  /* Kept listed when the entity's types no longer offer it, as the step still reads it. */
  const notOffered = picked !== null && !pickedGroup;
  const knownTypes = [...new Set(groups.flatMap(({ type }) => type ?? []))];
  const offersNothing = groups.every(
    ({ properties }) => properties.length === 0,
  );

  const pick = (property: EntityProperty) => {
    if (typeParameter !== undefined) {
      editor.setTypeArgument(stepId, typeParameter, property.valueKind.kind);
    }
    editor.setInputSource(stepId, input.name, {
      kind: "constant",
      payload: {
        kind: "EntityProperty",
        value: {
          kind: "entityProperty",
          propertyTypeBaseUrl: property.baseUrl,
        },
      },
    });
  };

  const needle = query.trim().toLowerCase();
  const pickedText = pickedTitle ?? picked;
  const items: ItemOrGroup<MenuItem>[] = [
    ...groups.flatMap(({ id, type, properties }): ItemOrGroup<MenuItem>[] => {
      const matching = properties.filter((property) =>
        property.title.toLowerCase().includes(needle),
      );

      return matching.length === 0
        ? []
        : [
            {
              id: id ?? anyTypeLabel,
              label: type ?? anyTypeLabel,
              items: matching.map((property) => ({
                /* A property several types have is listed under each. */
                id: `${id ?? "any"}:${property.baseUrl}`,
                text: property.title,
                icon: getKindIcon({ payloadKind: property.valueKind.kind }),
                selected: property.baseUrl === picked,
                onClick: () => pick(property),
              })),
            },
          ];
    }),
    ...(notOffered &&
    pickedText !== null &&
    pickedText.toLowerCase().includes(needle)
      ? [
          {
            id: picked,
            text: pickedText,
            icon: pickedKind
              ? getKindIcon({ payloadKind: pickedKind })
              : "circle",
            selected: true,
            onClick: () => {},
          } satisfies MenuItem,
        ]
      : []),
  ];

  if (items.length === 0) {
    items.push({
      id: "no-matches",
      text: offersNothing ? "No properties to read" : "No matching properties",
      disabled: true,
      onClick: () => {},
    });
  }

  const errors = problems.flatMap(({ code, message }) =>
    code === "missingInput"
      ? ["Required"]
      : /* Picking the property sets the type argument, so without one it's only `Required`. */
        code === "invalidTypeArgument"
        ? picked === null
          ? []
          : ["Choose the property again"]
        : [message],
  );

  const note = !entitySource
    ? "Choose the entity first"
    : notOffered && knownTypes.length > 0
      ? `${knownTypes.join(" or ")} entities don't have this property, so its value will be missing`
      : undefined;

  return (
    <Form.Field
      size="sm"
      layout="inline"
      label={label}
      required={input.required}
      errors={errors.length > 0 ? errors : undefined}
      descriptionBottom={note}
    >
      <Menu
        items={items}
        header={
          <SelectableListSearch
            value={query}
            onChange={setQuery}
            placeholder="Search"
            aria-label="Search properties"
          />
        }
        onOpen={(open) => {
          if (!open) {
            setQuery("");
          }
        }}
        trigger={
          <Button
            size="sm"
            variant="subtle"
            tone={errors.length > 0 ? "error" : "neutral"}
            aria-label={`${label}: ${pickedTitle ?? picked ?? (input.required ? "no property, required" : "no property")}`}
            className={trigger}
            disabled={!entitySource && picked === null}
          >
            <span className={triggerContent}>
              {picked === null ? (
                <span className={cx(triggerValue, placeholder)}>
                  Choose a property
                </span>
              ) : (
                <span className={triggerValue}>
                  {pickedGroup?.type && (
                    <>
                      <span className={triggerType}>{pickedGroup.type}</span>
                      <span className={triggerSeparator} aria-hidden="true">
                        ›
                      </span>
                    </>
                  )}
                  {pickedKind && (
                    <Icon
                      name={getKindIcon({ payloadKind: pickedKind })}
                      size="xs"
                      className={triggerIcon}
                    />
                  )}
                  <span className={triggerName}>{pickedTitle ?? picked}</span>
                </span>
              )}
              <Icon name="chevronDown" size="sm" />
            </span>
          </Button>
        }
      />
    </Form.Field>
  );
};
