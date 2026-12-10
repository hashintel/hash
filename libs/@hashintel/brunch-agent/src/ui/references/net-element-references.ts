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
  | "fusions"
>;

/**
 * An element by its kind, stored ID and stored name. `scope` names what
 * holds it, for a reader to tell elements of the same name apart; an empty
 * one is left out.
 */
const itemOf = (
  type: NetElementKind,
  { id, name }: { id: string; name: string },
  scope: string,
): TriggerItem =>
  scope.length > 0
    ? { id, type, label: name, description: scope }
    : { id, type, label: name };

/** The elements one net holds itself, under `scope`, the name of what holds the net. */
const netItems = (net: ElementNet, scope: string): TriggerItem[] => [
  ...net.places.map((place) => itemOf("place", place, scope)),
  ...net.transitions.map((transition) =>
    itemOf("transition", transition, scope),
  ),
  // An arc has no name, so it is not offered.
  ...(net.componentInstances ?? []).map((instance) =>
    itemOf("componentInstance", instance, scope),
  ),
  ...(net.fusions ?? []).map((fusion) => itemOf("fusion", fusion, scope)),
  ...net.types.flatMap((type) => {
    const typeScope = [scope, type.name]
      .filter((name) => name.length > 0)
      .join(" › ");
    return [
      itemOf("type", type, scope),
      ...type.elements.map(({ elementId, name }) =>
        itemOf("typeElement", { id: elementId, name }, typeScope),
      ),
    ];
  }),
  ...net.differentialEquations.map((equation) =>
    itemOf("differentialEquation", equation, scope),
  ),
  ...net.parameters.map((parameter) => itemOf("parameter", parameter, scope)),
];

/**
 * The `$` trigger's source: the net's named elements, in the root net and its
 * components, each by its kind, stored ID and stored name, with what holds it
 * where that is a component or a type. An element without a name is not
 * offered. A query matches a name containing it, in any case; an empty query
 * matches every name.
 */
export const netElementReferences = (net: SDCPN): TriggerAdapter => {
  const items = [
    ...netItems(net, ""),
    ...(net.scenarios ?? []).map((scenario) =>
      itemOf("scenario", scenario, ""),
    ),
    ...(net.metrics ?? []).map((metric) => itemOf("metric", metric, "")),
    ...(net.components ?? []).map((component) =>
      itemOf("component", component, ""),
    ),
    ...(net.components ?? []).flatMap((component) =>
      netItems(component, component.name),
    ),
  ].filter(({ label }) => label.length > 0);
  return {
    categories: () => [],
    categoryItems: () => [],
    search: (query) => {
      const lowerQuery = query.toLowerCase();
      return items.filter(({ label }) =>
        label.toLowerCase().includes(lowerQuery),
      );
    },
  };
};
