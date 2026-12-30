import { useMemo } from "react";

import { Button, SegmentedControl } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { usePropertyTypes } from "../../../shared/property-types-context";
import { DsComponentsScope } from "../ds-components-scope";
import { updateLabels, hasLookupContent } from "./model";
import { AddItems } from "./view-dashboard/add-items";
import { displayValue } from "./view-dashboard/display-value";
import { EditItem } from "./view-dashboard/edit-item";
import { FilePreviews } from "./view-dashboard/file-previews";
import { LinkPath } from "./view-dashboard/link-path";
import { LookupFilters } from "./view-dashboard/lookup-filters";
import { LookupResults } from "./view-dashboard/lookup-results";
import { PropertyMatch } from "./view-dashboard/property-match";
import { EditableItem, Reorder } from "./view-dashboard/sortable";
import { Stat, Stats } from "./view-dashboard/stats";

import type { Editing } from "./editing-dashboard";
import type { Lookup, View } from "./model";
import type { BaseUrl } from "@blockprotocol/type-system";
import type { HashEntity } from "@local/hash-graph-sdk/entity";

export const ViewDashboard = ({
  view,
  editing,
  entity,
}: {
  view: View;
  editing?: Editing;
  entity?: HashEntity;
}) => {
  const { propertyTypes } = usePropertyTypes({
    latestOnly: true,
    includeArchived: true,
  });
  const titles = useMemo(
    () =>
      new Map(
        Object.values(propertyTypes ?? {}).map(({ schema, metadata }) => [
          metadata.recordId.baseUrl,
          schema.title,
        ]),
      ),
    [propertyTypes],
  );
  const titleFor = (field: BaseUrl) =>
    titles.get(field) ??
    field.split("/").at(-2)?.replaceAll("-", " ") ??
    "Property";
  const { layout } = view;
  const { fields, lookup } = layout;
  const update = editing?.editor.updateLayout;
  const availableFields =
    editing?.fields.filter((field) => !fields.includes(field.url)) ?? [];
  const fieldSample = (url: BaseUrl) =>
    displayValue(entity?.properties[url], url);
  const setFields = update
    ? (next: BaseUrl[], edit?: { field: BaseUrl; label?: string }) =>
        update({
          ...layout,
          fields: next,
          fieldLabels: updateLabels(next, layout.fieldLabels, edit),
        })
    : undefined;
  const setLookup = (next?: Lookup) => update?.({ ...layout, lookup: next });
  const tableType = editing?.choices.find(
    (item) => item.metadata.recordId.baseUrl === lookup?.typeBaseUrl,
  );
  return (
    <DsComponentsScope>
      <div
        className={css({
          display: "flex",
          flexDirection: "column",
          gap: "5",
          minWidth: "0",
        })}
      >
        {view.kind === "entity" && (
          <>
            {editing && (
              <AddItems
                title="Featured properties"
                action="Add property"
                limit={fields.length >= 6}
                options={availableFields.map((field) => ({
                  id: field.url,
                  label: field.title,
                  sample: fieldSample(field.url),
                  onAdd: () => setFields?.([...fields, field.url]),
                }))}
              />
            )}
            {fields.length > 0 && (
              <Reorder
                items={fields}
                id={(field) => field}
                onChange={setFields}
              >
                <Stats>
                  {fields.map((field) => {
                    const label = layout.fieldLabels?.[field];
                    const title = label ?? titleFor(field);
                    const content = (
                      <Stat
                        key={field}
                        editing={!!editing}
                        label={title}
                        value={fieldSample(field)}
                      />
                    );
                    return setFields ? (
                      <EditableItem
                        key={field}
                        id={field}
                        title={title}
                        edit={
                          <EditItem
                            kind="property"
                            item={field}
                            label={label}
                            alternatives={availableFields.map(({ url }) => url)}
                            titleFor={titleFor}
                            sampleFor={fieldSample}
                            onApply={(next, name) =>
                              setFields(
                                fields.map((value) =>
                                  value === field ? next : value,
                                ),
                                { field: next, label: name },
                              )
                            }
                          />
                        }
                        onRemove={() =>
                          setFields(fields.filter((item) => item !== field))
                        }
                      >
                        {content}
                      </EditableItem>
                    ) : (
                      content
                    );
                  })}
                </Stats>
              </Reorder>
            )}
            <FilePreviews
              items={layout.filePreviews ?? []}
              entityId={entity?.entityId}
              editing={editing}
            />
            {editing && (
              <AddItems
                title={
                  tableType
                    ? `Look up ${
                        tableType.schema.titlePlural ?? tableType.schema.title
                      }`
                    : "Related entities"
                }
                action={lookup ? "Change type" : "Add lookup"}
                options={editing.choices
                  .filter(
                    (item) =>
                      item.metadata.recordId.baseUrl !== lookup?.typeBaseUrl,
                  )
                  .map((item) => ({
                    id: item.schema.$id,
                    label: item.schema.title,
                    onAdd: () =>
                      setLookup({
                        direction: lookup?.direction ?? "outgoing",
                        through: lookup?.through,
                        typeBaseUrl: item.metadata.recordId.baseUrl,
                        columns: [],
                      }),
                  }))}
              >
                {lookup && (
                  <>
                    <SegmentedControl
                      size="sm"
                      aria-label="Lookup method"
                      items={[
                        { value: "outgoing", label: "From this entity" },
                        { value: "incoming", label: "To this entity" },
                        { value: "matching", label: "By property" },
                      ]}
                      value={
                        lookup.direction === "instances"
                          ? "outgoing"
                          : lookup.direction
                      }
                      onChange={(direction) =>
                        setLookup({
                          ...lookup,
                          direction,
                          through:
                            direction === "matching"
                              ? undefined
                              : lookup.through,
                          comparison: undefined,
                        })
                      }
                    />
                    <Button
                      size="sm"
                      variant="ghost"
                      tone="neutral"
                      iconName="trash"
                      tooltip="Remove table"
                      onClick={() => setLookup()}
                    />
                  </>
                )}
              </AddItems>
            )}
          </>
        )}
        {editing &&
          (lookup?.direction === "outgoing" ||
            lookup?.direction === "incoming") && (
            <LinkPath
              lookup={lookup}
              choices={editing.choices}
              onChange={setLookup}
            />
          )}
        {editing && lookup?.direction === "matching" && (
          <PropertyMatch
            lookup={lookup}
            editing={editing}
            onChange={setLookup}
            sample={fieldSample}
          />
        )}
        {lookup && (hasLookupContent(lookup) || !!lookup.filters?.length) && (
          <LookupFilters
            lookup={lookup}
            options={editing?.filterable}
            onChange={setLookup}
          />
        )}
        {lookup && (
          <LookupResults
            key={
              String(entity?.entityId) +
              lookup.typeBaseUrl +
              lookup.direction +
              JSON.stringify(lookup.through)
            }
            lookup={lookup}
            editing={editing}
            entityId={entity?.entityId}
            sourceValue={
              lookup.comparison?.source &&
              entity?.properties[lookup.comparison.source]
            }
            fromType={
              view.kind === "type"
                ? view.type.metadata.recordId.baseUrl
                : undefined
            }
            titleFor={titleFor}
          />
        )}
      </div>
    </DsComponentsScope>
  );
};
