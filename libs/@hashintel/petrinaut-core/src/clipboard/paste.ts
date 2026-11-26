/**
 * @layerRoot core.clipboard
 * @role Serialises a selection and pastes it back, resolving name collisions
 */

import { getArcEndpointPlaceId } from "../document/arc-endpoints";
import { settleGroups } from "../document/groups";
import { generatePetrinautId } from "../document/petrinaut-id";
import { remapPlaceDynamics } from "../document/place-dynamics";
import { deduplicateName } from "./deduplicate-name";

import type { Component, SDCPN } from "../types/sdcpn";
import type { ClipboardPayload } from "./types";

/** Offset pasted nodes so they don't overlap originals */
const PASTE_OFFSET = 50;

/**
 * Paste a clipboard payload into an SDCPN, creating new UUIDs and deduplicating names.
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

  // Collect existing names for deduplication
  const existingPlaceNames = new Set(sdcpn.places.map((place) => place.name));
  const existingTransitionNames = new Set(
    sdcpn.transitions.map((transition) => transition.name),
  );
  const existingTypeNames = new Set(sdcpn.types.map((type) => type.name));
  const existingEquationNames = new Set(
    sdcpn.differentialEquations.map((equation) => equation.name),
  );
  const existingParameterNames = new Set(
    sdcpn.parameters.map((param) => param.name),
  );
  const existingVariableNames = new Set(
    sdcpn.parameters.map((param) => param.variableName),
  );

  // Pre-generate all new IDs
  for (const { id } of [
    ...data.places,
    ...data.transitions,
    ...data.types,
    ...data.differentialEquations,
    ...data.parameters,
    ...(data.groups ?? []),
  ]) {
    idMap.set(id, generatePetrinautId());
  }

  // A pasted item stays in its group: the copy of that group when the group
  // was copied with it, else the group itself when the net pasted into has
  // it, as a duplicate made next to its original does.
  const existingGroupIds = new Set((sdcpn.groups ?? []).map(({ id }) => id));
  const pastedGroupId = ({
    groupId,
  }: {
    groupId?: string;
  }): { groupId?: string } => {
    if (groupId === undefined) {
      return {};
    }
    const group =
      idMap.get(groupId) ?? (existingGroupIds.has(groupId) ? groupId : null);
    return group === null ? {} : { groupId: group };
  };

  // Paste groups
  if (data.groups !== undefined && data.groups.length > 0) {
    const target = sdcpn;
    target.groups ??= [];
    for (const { groupId: _groupId, ...group } of data.groups) {
      target.groups.push({
        ...group,
        id: idMap.get(group.id)!,
        ...pastedGroupId({ groupId: _groupId }),
      });
    }
  }

  // Paste types
  for (const type of data.types) {
    const newName = deduplicateName(type.name, existingTypeNames);
    existingTypeNames.add(newName);
    const newId = idMap.get(type.id)!;

    sdcpn.types.push({
      ...type,
      id: newId,
      name: newName,
      elements: type.elements.map((el) => ({
        ...el,
        elementId: generatePetrinautId(),
      })),
    });
    newItemIds.push({ type: "type", id: newId });
  }

  // Paste differential equations
  for (const equation of data.differentialEquations) {
    const newName = deduplicateName(equation.name, existingEquationNames);
    existingEquationNames.add(newName);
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
    const newName = deduplicateName(parameter.name, existingParameterNames);
    existingParameterNames.add(newName);
    const newVariableName = deduplicateName(
      parameter.variableName,
      existingVariableNames,
    );
    existingVariableNames.add(newVariableName);
    const newId = idMap.get(parameter.id)!;

    sdcpn.parameters.push({
      ...parameter,
      id: newId,
      name: newName,
      variableName: newVariableName,
    });
    newItemIds.push({ type: "parameter", id: newId });
  }

  // Paste places
  for (const place of data.places) {
    const newName = deduplicateName(place.name, existingPlaceNames);
    existingPlaceNames.add(newName);
    const newId = idMap.get(place.id)!;

    const { groupId: _groupId, ...placeFields } = place;
    sdcpn.places.push({
      ...placeFields,
      ...pastedGroupId(place),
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
    const newName = deduplicateName(transition.name, existingTransitionNames);
    existingTransitionNames.add(newName);
    const newId = idMap.get(transition.id)!;

    const { groupId: _groupId, ...transitionFields } = transition;
    sdcpn.transitions.push({
      ...transitionFields,
      ...pastedGroupId(transition),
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

  // A copied group whose nodes did not come along is left empty: it goes.
  if (data.groups !== undefined && data.groups.length > 0) {
    settleGroups(sdcpn);
  }

  return { newItemIds };
}
