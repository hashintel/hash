import { entityLabel } from "@hashintel/petrinaut-core";

import type { NetElementKind } from "../../petrinaut/petrinaut-tool-effects";
import type { TriggerAdapter, TriggerItem } from "@assistant-ui/react";
import type { Component, SDCPN } from "@hashintel/petrinaut-core";

/** What the root net and each component hold alike. */
type ElementNet = Pick<
  Component,
  | "places"
  | "transitions"
  | "types"
  | "differentialEquations"
  | "parameters"
  | "componentInstances"
>;

/** A named element of the net, offered by its label and found by its label or its name. */
type NamedElement = {
  readonly type: NetElementKind;
  readonly id: string;
  readonly name: string;
  readonly label: string;
  /** What holds the element, by its label: empty in the root net. */
  readonly scope: string;
  /** What holds the element, by its name, which is unique where it is held. */
  readonly scopeName: string;
};

/** A holder's path, outermost first, as one reader-facing string. */
const pathOf = (...parts: readonly string[]): string =>
  parts.filter((part) => part.length > 0).join(" › ");

/** What holds an element, by its label and by its name: both empty for the root net. */
type Holder = { scope: string; scopeName: string };

/**
 * An element by its kind, stored ID, stored name and the label a reader
 * knows it by: its title, or its name when it has none.
 */
const elementOf = (
  type: NetElementKind,
  element: { id: string; name: string; title?: string },
  holder: Holder,
): NamedElement => ({
  type,
  id: element.id,
  name: element.name,
  label: entityLabel(element),
  scope: holder.scope,
  scopeName: holder.scopeName,
});

const rootHolder: Holder = { scope: "", scopeName: "" };

/** The holder inside `holder` that `entity` stands for. */
const holderOf = (
  holder: Holder,
  entity: { name: string; title?: string },
): Holder => ({
  scope: pathOf(holder.scope, entityLabel(entity)),
  scopeName: pathOf(holder.scopeName, entity.name),
});

/** The elements one net holds itself, under `holder`, what holds the net. */
const netElements = (net: ElementNet, holder: Holder): NamedElement[] => [
  ...net.places.map((place) => elementOf("place", place, holder)),
  ...net.transitions.map((transition) =>
    elementOf("transition", transition, holder),
  ),
  // An arc and a fusion have no name, so neither is offered.
  ...(net.componentInstances ?? []).map((instance) =>
    elementOf("componentInstance", instance, holder),
  ),
  ...net.types.flatMap((type) => [
    elementOf("type", type, holder),
    ...type.elements.map((element) =>
      elementOf("typeElement", element, holderOf(holder, type)),
    ),
  ]),
  ...net.differentialEquations.map((equation) =>
    elementOf("differentialEquation", equation, holder),
  ),
  ...net.parameters.map((parameter) =>
    elementOf("parameter", parameter, holder),
  ),
];

/**
 * How a row can describe its element, from the fewest words to the most:
 * what holds it, by label; that and the element's name; what holds it, by
 * name, and the element's name. A name is unique where it is held, so the
 * last tells every element of a kind apart in a valid net.
 */
const descriptionsOf = ({
  scope,
  scopeName,
  name,
}: NamedElement): readonly [string, string, string] => {
  const describe = (...parts: readonly string[]) =>
    parts.filter((part) => part.length > 0).join(" · ");
  return [describe(scope), describe(scope, name), describe(scopeName, name)];
};

/**
 * Each element as a `$` suggestion. Its description says what holds it,
 * where that is a component or a type. Titles need not be unique, so where
 * rows would otherwise read alike (one kind, label and description), each
 * takes its next description until no two do.
 */
const itemsOf = (
  elements: readonly NamedElement[],
): { element: NamedElement; item: TriggerItem }[] => {
  const rows = elements.map((element) => ({
    element,
    descriptions: descriptionsOf(element),
    level: 0 as 0 | 1 | 2,
  }));
  const rowKey = ({ element, descriptions, level }: (typeof rows)[number]) =>
    JSON.stringify([element.type, element.label, descriptions[level]]);
  for (let changed = true; changed;) {
    const rowCounts = new Map<string, number>();
    for (const row of rows) {
      const key = rowKey(row);
      rowCounts.set(key, (rowCounts.get(key) ?? 0) + 1);
    }
    const alike = rows.filter(
      (row) => row.level < 2 && (rowCounts.get(rowKey(row)) ?? 0) > 1,
    );
    for (const row of alike) {
      row.level = row.level === 0 ? 1 : 2;
    }
    changed = alike.length > 0;
  }
  return rows.map(({ element, descriptions, level }) => {
    const { type, id, label } = element;
    const description = descriptions[level];
    return {
      element,
      item:
        description.length > 0
          ? { id, type, label, description }
          : { id, type, label },
    };
  });
};

/**
 * The `$` trigger's source: the net's named elements, in the root net and its
 * components, each by its kind, stored ID and label (its title, or its name),
 * with what holds it where that is a component or a type. An element without
 * a name is not offered. A query matches a label or a name containing it, in
 * any case; an empty query matches every element.
 */
export const netElementReferences = (net: SDCPN): TriggerAdapter => {
  const elements = [
    ...netElements(net, rootHolder),
    ...(net.scenarios ?? []).map((scenario) =>
      elementOf("scenario", scenario, rootHolder),
    ),
    ...(net.metrics ?? []).map((metric) =>
      elementOf("metric", metric, rootHolder),
    ),
    ...(net.components ?? []).map((component) =>
      elementOf("component", component, rootHolder),
    ),
    ...(net.components ?? []).flatMap((component) =>
      netElements(component, holderOf(rootHolder, component)),
    ),
  ].filter(({ name }) => name.length > 0);
  const offered = itemsOf(elements);
  return {
    categories: () => [],
    categoryItems: () => [],
    search: (query) => {
      const lowerQuery = query.toLowerCase();
      return offered
        .filter(
          ({ element: { label, name } }) =>
            label.toLowerCase().includes(lowerQuery) ||
            name.toLowerCase().includes(lowerQuery),
        )
        .map(({ item }) => item);
    },
  };
};
