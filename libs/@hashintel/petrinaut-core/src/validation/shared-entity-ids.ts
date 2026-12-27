/**
 * The ids of a document as what each one names.
 *
 * An id names one object of a document, whatever its kind and whichever net
 * holds it: a place, a transition, a component instance, a token type, a
 * differential equation, a parameter or a fusion of the root net or of a
 * component, a metric, a scenario, a component. A token attribute is found
 * through its token type and a scenario parameter through its scenario, so
 * the id of one is its own among the attributes of that type, the parameters
 * of that scenario.
 */

import { scopesOf, type Scope } from "./check-entity-names";
import { entityNameKindLabel } from "./entity-name";

import type { ID, SDCPN } from "../types/sdcpn";

/** An id two or more objects have where one object has it. */
export type SharedEntityId = {
  /** How many objects have the id. */
  holders: number;
  /** The sentence that refuses the edit which made them share it. */
  refusal: string;
};

type Holder = {
  id: ID;
  /** The object for a message: ``place `Queue` of the net``. */
  described: string;
};

/** The objects among which an id names one, and the rule a message states. */
type IdSpace = { rule: string; holders: Holder[] };

const documentRule = "Every object of a document has its own ID.";

const ownedRules: Partial<Record<Scope["space"], string>> = {
  typeElements: "Every dimension of a token type has its own ID.",
  scenarioParameters: "Every parameter of a scenario has its own ID.",
};

const namedHolders = ({ entries, where }: Scope): Holder[] =>
  entries.map(({ entityKind, id, name }) => ({
    id,
    described: `${entityNameKindLabel(entityKind)} \`${name}\` of ${where}`,
  }));

/** A fusion has no name: a message tells it by the net that holds it. */
const fusionHolders = (sdcpn: SDCPN): Holder[] => [
  ...(sdcpn.fusions ?? []).map(({ id }) => ({
    id,
    described: "a fusion of the net",
  })),
  ...(sdcpn.components ?? []).flatMap((component) =>
    (component.fusions ?? []).map(({ id }) => ({
      id,
      described: `a fusion of component ${component.name}`,
    })),
  ),
];

/**
 * Every space of the document under a key that tells it. Two token types
 * that share their id are found as one, so their attributes are one space.
 */
const idSpacesOf = (sdcpn: SDCPN): Map<string, IdSpace> => {
  const document: IdSpace = { rule: documentRule, holders: [] };
  const spaces = new Map([[JSON.stringify(["document"]), document]]);
  for (const scope of scopesOf(sdcpn)) {
    const ownedRule = ownedRules[scope.space];
    let space = document;
    if (ownedRule !== undefined) {
      const key = JSON.stringify([
        scope.space,
        scope.componentId,
        scope.ownerId ?? null,
      ]);
      space = spaces.get(key) ?? { rule: ownedRule, holders: [] };
      spaces.set(key, space);
    }
    space.holders.push(...namedHolders(scope));
  }
  document.holders.push(...fusionHolders(sdcpn));
  return spaces;
};

/** `one`, `one and two`, `one, two and three`. */
const listed = (parts: readonly string[]): string =>
  parts.length <= 1
    ? (parts[0] ?? "")
    : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)!}`;

/**
 * The ids two or more objects have where an id names one, each under a key
 * that tells where and the id. An edit makes an id shared when it adds a key,
 * or a holder to one.
 */
export const sharedEntityIds = (sdcpn: SDCPN): Map<string, SharedEntityId> => {
  const shared = new Map<string, SharedEntityId>();
  for (const [spaceKey, { rule, holders }] of idSpacesOf(sdcpn)) {
    const describedById = new Map<ID, string[]>();
    for (const { id, described } of holders) {
      const sharing = describedById.get(id);
      if (sharing) {
        sharing.push(described);
      } else {
        describedById.set(id, [described]);
      }
    }
    for (const [id, sharing] of describedById) {
      if (sharing.length > 1) {
        shared.set(JSON.stringify([spaceKey, id]), {
          holders: sharing.length,
          refusal: `The ID \`${id}\` would name ${listed(sharing)}. ${rule}`,
        });
      }
    }
  }
  return shared;
};
