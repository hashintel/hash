/**
 * @layerRoot core.clipboard
 * @role Serialises a selection and pastes it back, resolving id collisions
 */

import { getArcEndpointPlaceId } from "../document/arc-endpoints";
import {
  applyEntityIdChanges,
  takenEntityIds,
  type NetEntityKind,
} from "../document/entity-ids";
import { uniqueEntityId } from "../validation/entity-id";

import type { Component, ID, SDCPN } from "../types/sdcpn";
import type { ClipboardPayload } from "./types";

/** Offset pasted nodes so they don't overlap originals */
const PASTE_OFFSET = 50;

type PastedKind = Extract<
  NetEntityKind,
  "type" | "differentialEquation" | "parameter" | "place" | "transition"
>;

/**
 * A pasted entity whose id in the net is not the one it came with: numbered
 * because the net had that id, or put in the form of its kind.
 */
export type RenamedPastedId = { type: PastedKind; from: ID; to: ID };

/**
 * The id each pasted entity takes in the target net, in the order of
 * `entities`. An entity keeps its id where the net has no entity with it,
 * and otherwise takes it with the first number that makes it free. Entities
 * that keep their id are settled first, so a numbered copy never takes the
 * id another pasted entity came with.
 */
const pastedIdsFor = (
  entities: readonly { kind: PastedKind; id: ID }[],
  taken: Set<ID>,
): ID[] => {
  const pastedIds: (ID | undefined)[] = entities.map(({ kind, id }) => {
    if (uniqueEntityId(kind, id, taken) !== id) {
      return undefined;
    }
    taken.add(id);
    return id;
  });
  return pastedIds.map((pastedId, index) => {
    if (pastedId !== undefined) {
      return pastedId;
    }
    const { kind, id } = entities[index]!;
    const numbered = uniqueEntityId(kind, id, taken);
    taken.add(numbered);
    return numbered;
  });
};

/**
 * Paste a clipboard payload into a net. A pasted entity whose id the net
 * already has takes that id with a number, and the arcs, references and code
 * of the pasted entities follow it.
 * This mutates the net in place (designed to be called inside mutatePetriNetDefinition).
 *
 * Returns the IDs of the newly created items so they can be selected, and
 * the ids it changed so the caller can say so.
 */
export function pastePayloadIntoSDCPN(
  sdcpn: SDCPN | Component,
  payload: ClipboardPayload,
): {
  newItemIds: Array<{ type: string; id: string }>;
  renamedIds: RenamedPastedId[];
} {
  const { data } = payload;

  const pastedPlaceIds = new Set(data.places.map((place) => place.id));

  // The pasted entities as a net of their own, with the arcs that reach a
  // place outside it dropped.
  const copied = {
    types: data.types,
    differentialEquations: data.differentialEquations,
    parameters: data.parameters,
    places: data.places,
    transitions: data.transitions.map((transition) => ({
      ...transition,
      inputArcs: transition.inputArcs.flatMap((arc) => {
        const placeId = getArcEndpointPlaceId(arc);
        const { endpoint: _endpoint, placeId: _placeId, ...rest } = arc;
        return placeId && pastedPlaceIds.has(placeId)
          ? [{ ...rest, placeId }]
          : [];
      }),
      outputArcs: transition.outputArcs.flatMap((arc) => {
        const placeId = getArcEndpointPlaceId(arc);
        const { endpoint: _endpoint, placeId: _placeId, ...rest } = arc;
        return placeId && pastedPlaceIds.has(placeId)
          ? [{ ...rest, placeId }]
          : [];
      }),
    })),
  };

  const entities: { kind: PastedKind; id: ID }[] = [
    ...copied.types.map(({ id }) => ({ kind: "type" as const, id })),
    ...copied.differentialEquations.map(({ id }) => ({
      kind: "differentialEquation" as const,
      id,
    })),
    ...copied.parameters.map(({ id }) => ({ kind: "parameter" as const, id })),
    ...copied.places.map(({ id }) => ({ kind: "place" as const, id })),
    ...copied.transitions.map(({ id }) => ({
      kind: "transition" as const,
      id,
    })),
  ];
  // A net is the root of its own namespace: for a component this is the ids
  // of the component's net.
  const pastedIds = pastedIdsFor(entities, takenEntityIds(sdcpn, null));
  const renamedIds = entities.flatMap(({ kind, id }, index) => {
    const pastedId = pastedIds[index]!;
    return pastedId === id ? [] : [{ type: kind, from: id, to: pastedId }];
  });

  // What refers to a pasted entity follows the first entity that came with
  // that id. Each entity then takes its own id by position, so two entities
  // a payload gives one id still end up apart.
  const idChanges: Partial<Record<PastedKind, Map<ID, ID>>> = {};
  for (const [index, { kind, id }] of entities.entries()) {
    const changes = idChanges[kind] ?? new Map<ID, ID>();
    idChanges[kind] = changes;
    if (!changes.has(id)) {
      changes.set(id, pastedIds[index]!);
    }
  }
  const { document: pasted } = applyEntityIdChanges(copied, {
    nets: new Map([[null, { ids: idChanges }]]),
  });

  const newItemIds: Array<{ type: string; id: string }> = [];
  let position = 0;
  const nextPastedId = (type: PastedKind): ID => {
    const id = pastedIds[position]!;
    position += 1;
    newItemIds.push({ type, id });
    return id;
  };

  for (const type of pasted.types) {
    sdcpn.types.push({
      ...type,
      id: nextPastedId("type"),
      elements: type.elements.map((element) => ({ ...element })),
    });
  }

  for (const equation of pasted.differentialEquations) {
    sdcpn.differentialEquations.push({
      ...equation,
      id: nextPastedId("differentialEquation"),
    });
  }

  for (const parameter of pasted.parameters) {
    sdcpn.parameters.push({ ...parameter, id: nextPastedId("parameter") });
  }

  for (const place of pasted.places) {
    sdcpn.places.push({
      ...place,
      id: nextPastedId("place"),
      x: place.x + PASTE_OFFSET,
      y: place.y + PASTE_OFFSET,
      ...(place.dynamics === undefined
        ? {}
        : { dynamics: place.dynamics.map((term) => ({ ...term })) }),
    });
  }

  for (const transition of pasted.transitions) {
    sdcpn.transitions.push({
      ...transition,
      id: nextPastedId("transition"),
      x: transition.x + PASTE_OFFSET,
      y: transition.y + PASTE_OFFSET,
    });
  }

  return { newItemIds, renamedIds };
}
