import { entityLabel } from "@hashintel/petrinaut-core";

import {
  boundDirectiveLabel,
  typeElementDirectiveId,
} from "../../../contracts/hosts/petrinaut/references";

import type { NetElementKind } from "../../../contracts/hosts/petrinaut/petrinaut-tool-effects";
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

/**
 * A named element of the net, offered by its label and found by its label or
 * its name. A type element carries its owning type's id, since its own id is
 * unique only within that type.
 */
type NamedElement = {
  readonly type: NetElementKind;
  readonly id: string;
  readonly name: string;
  readonly label: string;
  readonly holder: Holder;
  readonly typeId?: string;
};

/**
 * What holds an element, as the picker hints at it: by label, and by name,
 * which is unique where it is held. Both are empty for the root net. Each
 * is worked out once per holder and shared by everything it holds.
 */
type Holder = { readonly hint: string; readonly nameHint: string };

/** How many characters of a title or a name a hint shows at most. */
const hintLength = 40;
const hintHead = 24;
const hintTail = hintLength - hintHead - 1;

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;
const isLowSurrogate = (code: number) => code >= 0xdc00 && code <= 0xdfff;

/**
 * A title or a name as the picker hints at it: whole when it is short, else
 * its start and end around an ellipsis. Only the shown ends are read, so a
 * long one costs no more than a short one. The label and the stored name
 * stay whole; this is only what a row says about where its element is.
 */
const hintOf = (text: string): string => {
  if (text.length <= hintLength) return text;
  const head = isHighSurrogate(text.charCodeAt(hintHead - 1))
    ? hintHead - 1
    : hintHead;
  const tailStart = text.length - hintTail;
  const tail = isLowSurrogate(text.charCodeAt(tailStart))
    ? tailStart + 1
    : tailStart;
  return `${text.slice(0, head)}…${text.slice(tail)}`;
};

/** A holder's path, outermost first, as one reader-facing string. */
const pathOf = (...parts: readonly string[]): string =>
  parts.filter((part) => part.length > 0).join(" › ");

/**
 * An element by its kind, stored ID, stored name and the label a reader
 * knows it by: its title, or its name when it has none.
 */
const elementOf = (
  type: NetElementKind,
  element: { id: string; name: string; title?: string },
  holder: Holder,
  typeId?: string,
): NamedElement => ({
  type,
  id: element.id,
  name: element.name,
  label: entityLabel(element),
  holder,
  ...(typeId === undefined ? {} : { typeId }),
});

const rootHolder: Holder = { hint: "", nameHint: "" };

/** The holder inside `holder` that `entity` stands for. */
const holderOf = (
  holder: Holder,
  entity: { name: string; title?: string },
): Holder => ({
  hint: pathOf(holder.hint, hintOf(entityLabel(entity))),
  nameHint: pathOf(holder.nameHint, hintOf(entity.name)),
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
  ...net.types.flatMap((type) => {
    const typeHolder = holderOf(holder, type);
    return [
      elementOf("type", type, holder),
      ...type.elements.map((element) =>
        elementOf("typeElement", element, typeHolder, type.id),
      ),
    ];
  }),
  ...net.differentialEquations.map((equation) =>
    elementOf("differentialEquation", equation, holder),
  ),
  ...net.parameters.map((parameter) =>
    elementOf("parameter", parameter, holder),
  ),
];

const describe = (...parts: readonly string[]): string =>
  parts.filter((part) => part.length > 0).join(" · ");

/**
 * How a row can describe its element, from the fewest words to the most:
 * what holds it, by label; that and the element's name; what holds it, by
 * name, and the element's name. A name is unique where it is held, so the
 * last tells every element of a kind apart in a valid net, whose names are
 * short enough to hint at whole. Every part is a hint, so each description
 * is short.
 */
const descriptionAt = (
  { holder, name }: NamedElement,
  level: 0 | 1 | 2,
): string =>
  level === 0
    ? holder.hint
    : level === 1
      ? describe(holder.hint, hintOf(name))
      : describe(holder.nameHint, hintOf(name));

/**
 * Each element as a `$` suggestion. Its description says what holds it,
 * where that is a component or a type. Titles need not be unique, so where
 * rows of one kind and label would otherwise read alike, each takes its
 * next description until none below the code-name level read alike. A type
 * element's item goes by its owning type's id and its own, so same-named
 * elements of different types stay distinct items; each label is bounded to
 * what a directive carries.
 */
const itemsOf = (
  elements: readonly NamedElement[],
): { element: NamedElement; item: TriggerItem }[] => {
  type Row = {
    readonly element: NamedElement;
    readonly shownLabel: string;
    level: 0 | 1 | 2;
    description: string;
  };
  // Labels are compared as shown, so labels that differ only past the bound
  // or in line breaks read alike.
  const groups = new Map<string, Row[]>();
  const rows: Row[] = elements.map((element) => {
    const shownLabel = boundDirectiveLabel(element.label);
    const row: Row = {
      element,
      shownLabel,
      level: 0,
      description: descriptionAt(element, 0),
    };
    const groupKey = `${element.type}\u0000${shownLabel}`;
    const group = groups.get(groupKey);
    if (group === undefined) {
      groups.set(groupKey, [row]);
    } else {
      group.push(row);
    }
    return row;
  });
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    for (;;) {
      const counts = new Map<string, number>();
      for (const { description } of group) {
        counts.set(description, (counts.get(description) ?? 0) + 1);
      }
      const alike = group.filter(
        ({ description, level }) =>
          level < 2 && (counts.get(description) ?? 0) > 1,
      );
      if (alike.length === 0) break;
      for (const row of alike) {
        row.level = row.level === 0 ? 1 : 2;
        row.description = descriptionAt(row.element, row.level);
      }
    }
  }
  return rows.map(({ element, shownLabel, description }) => {
    const { type, id, typeId } = element;
    return {
      element,
      item: {
        id:
          type === "typeElement" && typeId !== undefined
            ? typeElementDirectiveId(typeId, id)
            : id,
        type,
        label: shownLabel,
        ...(description.length > 0 ? { description } : {}),
      },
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
    ...(net.constraints ?? []).map((constraint) =>
      elementOf("constraint", constraint, rootHolder),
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
