/**
 * @layerRoot core.clipboard
 * @role Serialises a selection and pastes it back, resolving name collisions
 */

import { getArcEndpointPlaceId } from "../document/arc-endpoints";
import { followNameChanges, readCodeNames } from "../document/code-names";
import { generatePetrinautId } from "../document/petrinaut-id";
import { remapPlaceDynamics } from "../document/place-dynamics";
import { netEntityNames } from "../validation/check-entity-names";
import {
  isEntityName,
  settleEntityNames,
  type EntityNameKind,
} from "../validation/entity-name";

import type { Component, SDCPN } from "../types/sdcpn";
import type { ClipboardPayload } from "./types";

/** Offset pasted nodes so they don't overlap originals */
const PASTE_OFFSET = 50;

type Pasted = { id: string; name: string; title?: string };

/**
 * A pasted item that took another name than the one it was copied with: the
 * net had the name, or the name was not one of its kind.
 */
export type RenamedPastedItem = {
  type: "place" | "parameter" | "transition" | "type" | "differentialEquation";
  /** The id the item has in the net. */
  id: string;
  /** The name it was copied with. */
  from: string;
  /** The name it has in the net. */
  to: string;
};

/**
 * Gives each pasted entity the name it takes in a namespace that has
 * `taken`. A name that is not a name of its kind, as a payload copied by an
 * older build can hold, is kept as the `title` where `titled` says the kind
 * has one. A name that only took a number is not: the copy is a new entity.
 */
const settlePastedNames = (
  entities: readonly { kind: EntityNameKind; entity: Pasted }[],
  taken: Set<string>,
  titled: boolean,
): void => {
  const names = settleEntityNames(
    entities.map(({ kind, entity }) => ({ kind, name: entity.name })),
    taken,
  );
  entities.forEach(({ kind, entity }, index) => {
    const formerName = entity.name.trim();
    if (
      titled &&
      entity.title === undefined &&
      formerName !== "" &&
      !isEntityName(kind, formerName)
    ) {
      // eslint-disable-next-line no-param-reassign -- a copy made for the paste
      entity.title = formerName;
    }
    // eslint-disable-next-line no-param-reassign -- a copy made for the paste
    entity.name = names[index]!;
  });
};

/**
 * Paste a clipboard payload into a net, creating new UUIDs. A pasted entity
 * whose name the net already has takes the next free one: the net is one
 * namespace, so a pasted place cannot take the name of a transition either.
 * The pasted code follows the name each pasted entity takes, so a copied
 * transition reads the copy of its place.
 * This mutates the sdcpn in place (designed to be called inside mutatePetriNetDefinition).
 *
 * Returns the IDs of the newly created items so they can be selected, and
 * the items among them that took another name than the one they came with.
 */
export function pastePayloadIntoSDCPN(
  sdcpn: SDCPN | Component,
  payload: ClipboardPayload,
): {
  newItemIds: Array<{ type: string; id: string }>;
  renamedItems: RenamedPastedItem[];
} {
  const newItemIds: Array<{ type: string; id: string }> = [];

  // The pasted entities as a net of their own, under the ids they were
  // copied with: names are settled there and the code follows, before any
  // of it reaches the target.
  const data: SDCPN = {
    places: payload.data.places.map((place) => ({ ...place })),
    transitions: payload.data.transitions.map((transition) => ({
      ...transition,
    })),
    types: payload.data.types.map((type) => ({
      ...type,
      elements: type.elements.map((element) => ({ ...element })),
    })),
    differentialEquations: payload.data.differentialEquations.map(
      (equation) => ({ ...equation }),
    ),
    parameters: payload.data.parameters.map((parameter) => ({ ...parameter })),
  };
  const namesBefore = readCodeNames(data);
  const entitiesOf = <Kind extends EntityNameKind>(
    kind: Kind,
    entities: Pasted[],
  ) => entities.map((entity) => ({ kind, entity }));
  const items = [
    ...entitiesOf("place", data.places),
    ...entitiesOf("parameter", data.parameters),
    ...entitiesOf("transition", data.transitions),
    ...entitiesOf("type", data.types),
    ...entitiesOf("differentialEquation", data.differentialEquations),
  ];
  const copiedNames = items.map(({ entity }) => entity.name);
  settlePastedNames(items, netEntityNames(sdcpn), true);
  for (const type of data.types) {
    settlePastedNames(
      entitiesOf("typeElement", type.elements),
      new Set(),
      false,
    );
  }
  followNameChanges(data, namesBefore);

  // Build ID remapping: old ID -> new ID
  const idMap = new Map<string, string>();

  // Pre-generate all new IDs
  for (const { id } of [
    ...data.places,
    ...data.transitions,
    ...data.types,
    ...data.differentialEquations,
    ...data.parameters,
  ]) {
    idMap.set(id, generatePetrinautId());
  }

  // Paste types
  for (const type of data.types) {
    const newId = idMap.get(type.id)!;

    // A copied attribute that named an enum carries the link and the values
    // (see `serializeSelection`). It keeps the link where the net it lands in
    // has that enum, and otherwise lists the values itself.
    const enumIds = new Set((sdcpn.enums ?? []).map(({ id }) => id));
    sdcpn.types.push({
      ...type,
      id: newId,
      elements: type.elements.map((element) => {
        const { values, enumId, ...rest } = element;
        const linked = enumId !== undefined && enumIds.has(enumId);
        return {
          ...rest,
          id: generatePetrinautId(),
          ...(linked ? { enumId } : {}),
          ...(!linked && values !== undefined
            ? {
                values: values.map((value) => ({
                  ...value,
                  id: generatePetrinautId(),
                })),
              }
            : {}),
        };
      }),
    });
    newItemIds.push({ type: "type", id: newId });
  }

  // Paste differential equations
  for (const equation of data.differentialEquations) {
    const newId = idMap.get(equation.id)!;

    sdcpn.differentialEquations.push({
      ...equation,
      id: newId,
      // Remap colorId if the type was also copied, otherwise keep original
      colorId: equation.colorId
        ? (idMap.get(equation.colorId) ?? equation.colorId)
        : null,
    });
    newItemIds.push({ type: "differentialEquation", id: newId });
  }

  // Paste parameters
  for (const parameter of data.parameters) {
    const newId = idMap.get(parameter.id)!;

    sdcpn.parameters.push({
      ...parameter,
      id: newId,
    });
    newItemIds.push({ type: "parameter", id: newId });
  }

  // Paste places
  for (const place of data.places) {
    const newId = idMap.get(place.id)!;

    sdcpn.places.push({
      ...place,
      id: newId,
      x: place.x + PASTE_OFFSET,
      y: place.y + PASTE_OFFSET,
      // Remap references if the referenced items were also copied
      colorId:
        place.colorId !== null
          ? (idMap.get(place.colorId) ?? place.colorId)
          : null,
      ...remapPlaceDynamics(
        place,
        (equationId) => idMap.get(equationId) ?? equationId,
      ),
    });
    newItemIds.push({ type: "place", id: newId });
  }

  // Paste transitions (with remapped arc references)
  for (const transition of data.transitions) {
    const newId = idMap.get(transition.id)!;

    sdcpn.transitions.push({
      ...transition,
      id: newId,
      x: transition.x + PASTE_OFFSET,
      y: transition.y + PASTE_OFFSET,
      inputArcs: transition.inputArcs
        .map((arc) => {
          const placeId = getArcEndpointPlaceId(arc);
          const { endpoint: _endpoint, placeId: _placeId, ...rest } = arc;
          return placeId && idMap.has(placeId)
            ? {
                ...rest,
                placeId: idMap.get(placeId)!,
              }
            : null;
        })
        .filter((arc): arc is NonNullable<typeof arc> => arc !== null),
      outputArcs: transition.outputArcs
        .map((arc) => {
          const placeId = getArcEndpointPlaceId(arc);
          const { endpoint: _endpoint, placeId: _placeId, ...rest } = arc;
          return placeId && idMap.has(placeId)
            ? {
                ...rest,
                placeId: idMap.get(placeId)!,
              }
            : null;
        })
        .filter((arc): arc is NonNullable<typeof arc> => arc !== null),
    });
    newItemIds.push({ type: "transition", id: newId });
  }

  const renamedItems = items.flatMap(
    ({ kind, entity }, index): RenamedPastedItem[] => {
      const from = copiedNames[index]!;
      return from === entity.name
        ? []
        : [{ type: kind, id: idMap.get(entity.id)!, from, to: entity.name }];
    },
  );

  return { newItemIds, renamedItems };
}
