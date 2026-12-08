/**
 * @layerRoot core.clipboard
 * @role Serialises a selection and pastes it back, resolving name collisions
 */

import { getArcEndpointPlaceId } from "../document/arc-endpoints";
import { generatePetrinautId } from "../document/petrinaut-id";
import { remapPlaceDynamics } from "../document/place-dynamics";
import { netEntityNames } from "../validation/check-entity-names";
import {
  uniqueEntityName,
  type EntityNameKind,
} from "../validation/entity-name";

import type { Component, SDCPN } from "../types/sdcpn";
import type { ClipboardPayload } from "./types";

/** Offset pasted nodes so they don't overlap originals */
const PASTE_OFFSET = 50;

/**
 * Paste a clipboard payload into a net, creating new UUIDs. A pasted entity
 * whose name the net already has takes the next free one: the net is one
 * namespace, so a pasted place cannot take the name of a transition either.
 * This mutates the sdcpn in place (designed to be called inside mutatePetriNetDefinition).
 *
 * Returns the IDs of the newly created items so they can be selected.
 */
export function pastePayloadIntoSDCPN(
  sdcpn: SDCPN | Component,
  payload: ClipboardPayload,
): { newItemIds: Array<{ type: string; id: string }> } {
  const { data } = payload;
  const newItemIds: Array<{ type: string; id: string }> = [];

  // Build ID remapping: old ID -> new ID
  const idMap = new Map<string, string>();

  // The names the net has, and each one a pasted entity takes.
  const takenNames = netEntityNames(sdcpn);
  const freeName = (kind: EntityNameKind, name: string): string => {
    const free = uniqueEntityName(kind, name, takenNames);
    takenNames.add(free);
    return free;
  };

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
    const newName = freeName("type", type.name);
    const newId = idMap.get(type.id)!;

    sdcpn.types.push({
      ...type,
      id: newId,
      name: newName,
      elements: type.elements.map((el) => ({
        ...el,
        id: generatePetrinautId(),
      })),
    });
    newItemIds.push({ type: "type", id: newId });
  }

  // Paste differential equations
  for (const equation of data.differentialEquations) {
    const newName = freeName("differentialEquation", equation.name);
    const newId = idMap.get(equation.id)!;

    sdcpn.differentialEquations.push({
      ...equation,
      id: newId,
      name: newName,
      // Remap colorId if the type was also copied, otherwise keep original
      colorId: equation.colorId
        ? (idMap.get(equation.colorId) ?? equation.colorId)
        : null,
    });
    newItemIds.push({ type: "differentialEquation", id: newId });
  }

  // Paste parameters
  for (const parameter of data.parameters) {
    const newName = freeName("parameter", parameter.name);
    const newId = idMap.get(parameter.id)!;

    sdcpn.parameters.push({
      ...parameter,
      id: newId,
      name: newName,
    });
    newItemIds.push({ type: "parameter", id: newId });
  }

  // Paste places
  for (const place of data.places) {
    const newName = freeName("place", place.name);
    const newId = idMap.get(place.id)!;

    sdcpn.places.push({
      ...place,
      id: newId,
      name: newName,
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
    const newName = freeName("transition", transition.name);
    const newId = idMap.get(transition.id)!;

    sdcpn.transitions.push({
      ...transition,
      id: newId,
      name: newName,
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

  return { newItemIds };
}
