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
};

/**
 * An element by its kind, stored ID, stored name and the label a reader
 * knows it by: its title, or its name when it has none.
 */
const elementOf = (
  type: NetElementKind,
  element: { id: string; name: string; title?: string },
  scope: string,
): NamedElement => ({
  type,
  id: element.id,
  name: element.name,
  label: entityLabel(element),
  scope,
});

/** The elements one net holds itself, under `scope`, the label of what holds the net. */
const netElements = (net: ElementNet, scope: string): NamedElement[] => [
  ...net.places.map((place) => elementOf("place", place, scope)),
  ...net.transitions.map((transition) =>
    elementOf("transition", transition, scope),
  ),
  // An arc and a fusion have no name, so neither is offered.
  ...(net.componentInstances ?? []).map((instance) =>
    elementOf("componentInstance", instance, scope),
  ),
  ...net.types.flatMap((type) => {
    const typeScope = [scope, entityLabel(type)]
      .filter((label) => label.length > 0)
      .join(" › ");
    return [
      elementOf("type", type, scope),
      ...type.elements.map((element) =>
        elementOf("typeElement", element, typeScope),
      ),
    ];
  }),
  ...net.differentialEquations.map((equation) =>
    elementOf("differentialEquation", equation, scope),
  ),
  ...net.parameters.map((parameter) =>
    elementOf("parameter", parameter, scope),
  ),
];

/**
 * Each element as a `$` suggestion. Its description says what holds it,
 * where that is a component or a type. Titles need not be unique, so where
 * rows would otherwise read alike (one label, kind and scope), each also
 * names its element's name, which is unique where it is held.
 */
const itemsOf = (
  elements: readonly NamedElement[],
): { element: NamedElement; item: TriggerItem }[] => {
  const rowKey = ({ type, label, scope }: NamedElement) =>
    JSON.stringify([type, label, scope]);
  const rowCounts = new Map<string, number>();
  for (const element of elements) {
    const key = rowKey(element);
    rowCounts.set(key, (rowCounts.get(key) ?? 0) + 1);
  }
  return elements.map((element) => {
    const { type, id, label, scope, name } = element;
    const description = [
      scope,
      (rowCounts.get(rowKey(element)) ?? 0) > 1 ? name : "",
    ]
      .filter((part) => part.length > 0)
      .join(" · ");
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
    ...netElements(net, ""),
    ...(net.scenarios ?? []).map((scenario) =>
      elementOf("scenario", scenario, ""),
    ),
    ...(net.metrics ?? []).map((metric) => elementOf("metric", metric, "")),
    ...(net.components ?? []).map((component) =>
      elementOf("component", component, ""),
    ),
    ...(net.components ?? []).flatMap((component) =>
      netElements(component, entityLabel(component)),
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
