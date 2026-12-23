/**
 * The state of a net as its visualizers read it: every place by name with
 * its count and its tokens, and the values of the net's parameters. The
 * editor's own pictures and those of plugins read it from here.
 */
import { use } from "react";

import {
  createUserKeyedRecord,
  deriveDefaultParameterValues,
  mergeParameterValues,
} from "@hashintel/petrinaut-core";

import { useSDCPNState } from "../../react/document/sdcpn-context";
import { useCompositionStateIndex } from "../../react/document/use-composition-state";
import { useDefaultParameterValues } from "../../react/document/use-default-parameter-values";
import { SimulationContext } from "../../react/simulation/context";
import {
  countPlaceTokens,
  maxCountedTokens,
  readPlaceTokens,
} from "./place-tokens";

import type { SimulationFrameReader } from "../../react/simulation/context";
import type { VisualizerState } from "../plugins/plugin-visualizer";
import type { Component, SDCPN, ViewPlaces } from "@hashintel/petrinaut-core";

/** The root net, or a component: what a net's visualizer can belong to. */
export type VisualizedNet = SDCPN | Component;

/** A state of a net to draw, or why it cannot be drawn. */
export type NetState =
  | { readonly ok: true; readonly state: VisualizerState }
  | { readonly ok: false; readonly message: string };

/**
 * Reads the state of `net` for a frame. Without a frame the places hold the
 * initial marking. A later place of the same name wins, as it does where the
 * code is checked. Places that together hold more tokens than a picture is
 * drawn from are not read.
 *
 * `path` is the component instances that lead from the root net to the state
 * read: empty for the root net. `null` reads the net holding no token, as a
 * component nothing instantiates does.
 *
 * The parameters are those the net's code reads. The root net reads the
 * run's. A component reads those of the instance drawn, and its own defaults
 * where no instance is.
 */
export const useNetStateReader = (
  net: VisualizedNet,
  path: readonly string[] | null,
): ((frameReader: SimulationFrameReader | null) => NetState) => {
  const extensions = useSDCPNState((document) => document.extensions);
  const { initialMarking, parameterValues } = use(SimulationContext);
  const rootDefaults = useDefaultParameterValues();
  const stateIndex = useCompositionStateIndex();

  const instanceValues =
    path === null || path.length === 0
      ? null
      : stateIndex.instanceParameterValues(path);
  const parameters: VisualizerState["parameters"] =
    path?.length === 0
      ? mergeParameterValues(parameterValues, rootDefaults)
      : (instanceValues ??
        (extensions.parameters
          ? deriveDefaultParameterValues(net.parameters)
          : {}));

  return (frameReader) => {
    const places = createUserKeyedRecord<ViewPlaces[string]>();
    if (path === null) {
      for (const place of net.places) {
        places[place.name] = { count: 0, tokens: [] };
      }
      return { ok: true, state: { places, parameters } };
    }

    // A frame holds the state of a fused place under the place its fusion
    // leaves. The marking is still keyed by the places it was given for.
    const marking = frameReader
      ? initialMarking
      : stateIndex.flatInitialMarking(initialMarking);
    const sources = net.places.map((place) => ({
      place,
      placeType:
        extensions.colors && place.colorId
          ? (net.types.find((type) => type.id === place.colorId) ?? null)
          : null,
      stateId: stateIndex.flatPlaceId(path, place.id),
      frameReader,
      initialMarking: marking,
    }));
    let tokenCount = 0;
    for (const source of sources) {
      tokenCount += countPlaceTokens(source);
    }
    if (tokenCount > maxCountedTokens) {
      return {
        ok: false,
        message: `The places of this net hold more than ${maxCountedTokens.toLocaleString("en-US")} tokens together, too many to draw.`,
      };
    }
    for (const source of sources) {
      const tokens = readPlaceTokens(source);
      places[source.place.name] = { count: tokens.length, tokens };
    }
    return { ok: true, state: { places, parameters } };
  };
};
