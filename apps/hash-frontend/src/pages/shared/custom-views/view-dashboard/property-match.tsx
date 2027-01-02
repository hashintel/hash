import { Button, Menu } from "@hashintel/ds-components";

import { hint, row } from "../styles";

import type { FilterableProperty } from "../../entities-visualizer/shared/property-filters/property-filter";
import type { Editing } from "../editing-dashboard";
import type { Lookup } from "../model";
import type { BaseUrl } from "@blockprotocol/type-system";

const scalarKind = ({ kind }: FilterableProperty) => {
  if (kind === "opaque" || kind === "textList") {
    return;
  }
  return kind === "enum" ? "string" : kind;
};

export const PropertyMatch = ({
  lookup,
  editing,
  onChange,
  sample,
}: {
  lookup: Lookup;
  editing: Editing;
  onChange: (next: Lookup) => void;
  sample: (url: BaseUrl) => string;
}) => {
  const { comparison } = lookup;
  const { sourceProperties, filterable } = editing;
  const sourcesFor = (property: FilterableProperty) =>
    sourceProperties.filter(
      (source) => scalarKind(source) === scalarKind(property),
    );
  const targets = filterable.filter(
    (property) => scalarKind(property) && sourcesFor(property).length,
  );
  const target = targets.find(({ baseUrl }) => baseUrl === comparison?.target);
  const sources = target ? sourcesFor(target) : [];
  const source = sources.find(({ baseUrl }) => baseUrl === comparison?.source);
  if (!targets.length) {
    return (
      <p className={hint}>
        These types have no compatible text, number or boolean properties. Try
        another type or follow a link.
      </p>
    );
  }
  return (
    <div className={row}>
      <span className={hint}>Where</span>
      <Menu
        trigger={
          <Button
            size="sm"
            variant="subtle"
            tone="neutral"
            iconName="chevronDown"
            iconPosition="right"
            aria-label="Property on results"
          >
            {target?.title ?? "Choose property"}
          </Button>
        }
        items={targets.map((property) => ({
          id: property.baseUrl,
          text: property.title,
          selected: target === property,
          selectedStyle: "tick" as const,
          onClick: () => {
            const same = sourcesFor(property).find(
              ({ baseUrl }) => baseUrl === property.baseUrl,
            );
            const next =
              same ??
              sourcesFor(property).find(
                ({ baseUrl }) => baseUrl === source?.baseUrl,
              );
            onChange({
              ...lookup,
              comparison: { target: property.baseUrl, source: next?.baseUrl },
            });
          },
        }))}
      />
      {target && (
        <>
          <span className={hint}>equals this entity’s</span>
          <Menu
            trigger={
              <Button
                size="sm"
                variant="subtle"
                tone="neutral"
                iconName="chevronDown"
                iconPosition="right"
                aria-label="Property on this entity"
              >
                {source?.title ?? "Choose property"}
              </Button>
            }
            items={sources.map((property) => ({
              id: property.baseUrl,
              text: property.title,
              selected: source === property,
              selectedStyle: "tick" as const,
              onClick: () =>
                onChange({
                  ...lookup,
                  comparison: {
                    target: target.baseUrl,
                    source: property.baseUrl,
                  },
                }),
            }))}
          />
          {source && <span className={hint}>{sample(source.baseUrl)}</span>}
        </>
      )}
    </div>
  );
};
