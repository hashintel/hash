import { useQuery } from "@apollo/client";
import { useState } from "react";

import { extractBaseUrl } from "@blockprotocol/type-system";
import { Button } from "@hashintel/ds-components";
import {
  deserializeQueryEntitiesResponse,
  getClosedMultiEntityTypeFromMap,
} from "@local/hash-graph-sdk/entity";
import { generateEntityLabel } from "@local/hash-isomorphic-utils/generate-entity-label";
import { currentTimeInstantTemporalAxes } from "@local/hash-isomorphic-utils/graph-queries";

import { queryEntitiesQuery } from "../../../graphql/queries/knowledge/entity.queries";
import { useLatestEntityTypesOptional } from "../../../shared/entity-types-context/hooks";
import { useEntityTypesContextRequired } from "../../../shared/entity-types-context/hooks/use-entity-types-context-required";
import { usePropertyTypes } from "../../../shared/property-types-context";
import { useDataTypesContext } from "../data-types-context";
import { DsComponentsScope } from "../ds-components-scope";
import { deriveFilterableProperties } from "../entities-visualizer/shared/property-filters/derive-filterable-properties";
import { lookupFilter } from "./lookup";
import { hasLookupContent } from "./model";
import { heading, stack, row, hint } from "./styles";
import { copyName } from "./use-view-editor";
import { ViewDashboard } from "./view-dashboard";

import type {
  QueryEntitiesQuery,
  QueryEntitiesQueryVariables,
} from "../../../graphql/api-types.gen";
import type { FilterableProperty } from "../entities-visualizer/shared/property-filters/property-filter";
import type { Editor } from "./use-view-editor";
import type {
  BaseUrl,
  EntityTypeWithMetadata,
} from "@blockprotocol/type-system";
import type { HashEntity } from "@local/hash-graph-sdk/entity";

type Field = { url: BaseUrl; title: string; numeric: boolean };
export type Editing = {
  editor: Editor;
  fields: Field[];
  linkTypes: { url: BaseUrl; title: string }[];
  columns: Field[];
  filterable: FilterableProperty[];
  sourceProperties: FilterableProperty[];
  choices: EntityTypeWithMetadata[];
};

export const EditingDashboard = ({
  editor,
  entity,
}: {
  editor: Editor;
  entity?: HashEntity;
}) => {
  const { group, current } = editor;
  const { type, kind } = group;
  const { lookup } = current.layout;
  const { entityTypes, entityTypeParentIds, isSpecialEntityTypeLookup } =
    useEntityTypesContextRequired();
  const { latestEntityTypes } = useLatestEntityTypesOptional();
  const { propertyTypes } = usePropertyTypes({ includeArchived: true });
  const { dataTypes } = useDataTypesContext();
  const [index, setIndex] = useState(0);
  const preview = kind === "entity" && !entity;
  const { data, loading, error } = useQuery<
    QueryEntitiesQuery,
    QueryEntitiesQueryVariables
  >(queryEntitiesQuery, {
    skip: !preview,
    variables: {
      request: {
        filter: lookupFilter({
          direction: "instances",
          typeBaseUrl: type.metadata.recordId.baseUrl,
          columns: [],
        }),
        includeDrafts: false,
        includeEntityTypes: "closed",
        includePermissions: false,
        limit: 20,
        temporalAxes: currentTimeInstantTemporalAxes,
      },
    },
  });
  const result = data
    ? deserializeQueryEntitiesResponse(data.queryEntities)
    : undefined;
  const samples = result?.entities ?? [];
  const sample = samples[index];
  const fieldsFor = (source: EntityTypeWithMetadata) => {
    const typeIds = new Set([
      source.schema.$id,
      ...(entityTypeParentIds?.[source.schema.$id] ?? []),
    ]);
    const options = new Map<BaseUrl, Field>();
    for (const { schema } of entityTypes ?? []) {
      if (!typeIds.has(schema.$id)) {
        continue;
      }
      for (const property of Object.values(schema.properties)) {
        const ref = "$ref" in property ? property.$ref : property.items.$ref;
        const url = extractBaseUrl(ref);
        const definition = propertyTypes?.[ref]?.schema;
        options.set(url, {
          url,
          title: definition?.title ?? url.split("/").at(-2) ?? url,
          numeric:
            "$ref" in property &&
            !!definition?.oneOf.some((value) => {
              const dataType =
                "$ref" in value ? dataTypes?.[value.$ref]?.schema : undefined;
              return (
                dataType && "type" in dataType && dataType.type === "number"
              );
            }),
        });
      }
    }
    return Array.from(options.values()).sort((left, right) =>
      left.title.localeCompare(right.title),
    );
  };
  const choices =
    latestEntityTypes
      ?.slice()
      .sort((left, right) =>
        left.schema.title.localeCompare(right.schema.title),
      ) ?? [];

  const related =
    kind === "type"
      ? type
      : choices.find(
          (item) => item.metadata.recordId.baseUrl === lookup?.typeBaseUrl,
        );
  const filterableFor = (source?: EntityTypeWithMetadata) =>
    source && dataTypes && propertyTypes && entityTypes
      ? deriveFilterableProperties({
          dataTypes,
          entityTypeIds: [source.schema.$id],
          entityTypeParentIds: entityTypeParentIds ?? {},
          entityTypes,
          propertyTypes,
        }).filter((property) => property.filterable)
      : [];
  const editing = {
    filterable: filterableFor(related),
    sourceProperties:
      lookup?.direction === "matching" ? filterableFor(type) : [],
    editor,
    fields: fieldsFor(type),
    columns: related ? fieldsFor(related) : [],
    choices,
    linkTypes: choices
      .filter(({ schema }) => isSpecialEntityTypeLookup?.[schema.$id]?.isLink)
      .map(({ schema, metadata }) => ({
        url: metadata.recordId.baseUrl,
        title: schema.title,
      })),
  };
  return (
    <DsComponentsScope>
      <div className={stack}>
        {preview && (
          <div className={row}>
            <span className={hint}>Previewing</span>
            <span>
              {sample
                ? generateEntityLabel(
                    result?.closedMultiEntityTypes
                      ? getClosedMultiEntityTypeFromMap(
                          result.closedMultiEntityTypes,
                          sample.metadata.entityTypeIds,
                        )
                      : null,
                    sample,
                  )
                : loading
                  ? "Loading example…"
                  : error
                    ? "Example unavailable"
                    : "No visible examples"}
            </span>
            {samples.length > 1 && (
              <>
                <Button
                  size="xs"
                  variant="ghost"
                  tone="neutral"
                  iconName="arrowLeft"
                  aria-label="Previous example"
                  onClick={() =>
                    setIndex((index - 1 + samples.length) % samples.length)
                  }
                />
                <Button
                  size="xs"
                  variant="ghost"
                  tone="neutral"
                  iconName="arrowRight"
                  aria-label="Next example"
                  onClick={() => setIndex((index + 1) % samples.length)}
                />
              </>
            )}
          </div>
        )}
        {!editor.existing &&
          !current.layout.fields.length &&
          !hasLookupContent(lookup) && (
            <section className={stack}>
              <h2 className={heading}>What would you like to show?</h2>
              {group.views.length > 0 && (
                <div className={row}>
                  <span className={hint}>Use a saved view as a template</span>
                  {group.views.map((view) => (
                    <Button
                      key={view.id}
                      size="sm"
                      variant="subtle"
                      tone="neutral"
                      iconName="copy"
                      onClick={() =>
                        editor.change({
                          name: current.name.trim() || copyName(group, view),
                          layout: view.layout,
                        })
                      }
                    >
                      {view.name}
                    </Button>
                  ))}
                </div>
              )}
              {kind === "entity" && (
                <p className={hint}>
                  Start from scratch with properties of this entity or look up
                  related entities.
                </p>
              )}
            </section>
          )}
        <ViewDashboard
          view={{ ...group, ...current }}
          entity={entity ?? sample}
          editing={editing}
        />
      </div>
    </DsComponentsScope>
  );
};
