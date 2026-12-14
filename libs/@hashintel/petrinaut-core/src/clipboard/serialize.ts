import { getArcEndpointPlaceId } from "../document/arc-endpoints";
import { enumValuesOf } from "../document/enums";
import { migrateLegacyNameKeys } from "../file-format/legacy/migrate-legacy-name-keys";
import {
  CLIPBOARD_FORMAT_VERSION,
  type ClipboardPayload,
  clipboardPayloadSchema,
} from "./types";

import type { SelectionMap } from "../document/selection";
import type { SDCPN } from "../types/sdcpn";

/**
 * Collect the selected items from the SDCPN into a clipboard payload.
 * Arcs between selected nodes are automatically included within their transitions.
 */
export function serializeSelection(
  sdcpn: SDCPN,
  selection: SelectionMap,
  documentId: string | null,
): ClipboardPayload {
  const selectedPlaceIds = new Set<string>();
  const selectedTransitionIds = new Set<string>();
  const selectedTypeIds = new Set<string>();
  const selectedEquationIds = new Set<string>();
  const selectedParameterIds = new Set<string>();

  for (const [id, item] of selection) {
    switch (item.type) {
      case "place":
        selectedPlaceIds.add(id);
        break;
      case "transition":
        selectedTransitionIds.add(id);
        break;
      case "type":
        selectedTypeIds.add(id);
        break;
      case "differentialEquation":
        selectedEquationIds.add(id);
        break;
      case "parameter":
        selectedParameterIds.add(id);
        break;
      // Arcs are not independently selected for copy — they come with their transitions
    }
  }

  const places = sdcpn.places.filter((place) => selectedPlaceIds.has(place.id));
  // An attribute that names an enum is copied with that enum's values beside
  // the link, so the payload stands without the net it was copied from.
  const types = sdcpn.types
    .filter((type) => selectedTypeIds.has(type.id))
    .map((type) => ({
      ...type,
      elements: type.elements.map((element) =>
        element.enumId === undefined
          ? element
          : { ...element, values: enumValuesOf(element, sdcpn.enums) },
      ),
    }));
  const differentialEquations = sdcpn.differentialEquations.filter((equation) =>
    selectedEquationIds.has(equation.id),
  );
  const parameters = sdcpn.parameters.filter((param) =>
    selectedParameterIds.has(param.id),
  );

  // For transitions, only keep arcs that reference selected places
  const transitions = sdcpn.transitions
    .filter((transition) => selectedTransitionIds.has(transition.id))
    .map((transition) => ({
      ...transition,
      inputArcs: transition.inputArcs.filter((arc) => {
        const placeId = getArcEndpointPlaceId(arc);
        return placeId ? selectedPlaceIds.has(placeId) : false;
      }),
      outputArcs: transition.outputArcs.filter((arc) => {
        const placeId = getArcEndpointPlaceId(arc);
        return placeId ? selectedPlaceIds.has(placeId) : false;
      }),
    }));

  return {
    format: "petrinaut-sdcpn",
    version: CLIPBOARD_FORMAT_VERSION,
    documentId,
    data: { places, transitions, types, differentialEquations, parameters },
  };
}

/**
 * A payload copied by a build that named a parameter by its `variableName`
 * and a token attribute by its `elementId`, under the keys this build reads.
 */
const withCurrentNameKeys = (payload: unknown): unknown =>
  typeof payload === "object" && payload !== null && "data" in payload
    ? { ...payload, data: migrateLegacyNameKeys(payload.data) }
    : payload;

/**
 * Try to parse a clipboard string into a ClipboardPayload.
 * Returns null if the string is not a valid petrinaut clipboard payload.
 */
export function parseClipboardPayload(text: string): ClipboardPayload | null {
  try {
    const json: unknown = JSON.parse(text);
    const result = clipboardPayloadSchema.safeParse(withCurrentNameKeys(json));
    return result.success ? result.data : null;
  } catch {
    // Not valid JSON
    return null;
  }
}
