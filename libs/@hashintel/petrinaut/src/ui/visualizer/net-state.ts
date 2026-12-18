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

import { SDCPNContext } from "../../react/document/sdcpn-context";
import { useCompositionStateIndex } from "../../react/document/use-composition-state";
import { useDefaultParameterValues } from "../../react/document/use-default-parameter-values";
import { SimulationContext } from "../../react/simulation/context";
import { maxCountedTokens, readPlaceTokens } from "./place-tokens";

import type { SimulationFrameReader } from "../../react/simulation/context";
import type { Component, SDCPN, ViewPlaces } from "@hashintel/petrinaut-core";

/** The root net, or a component: what a net's visualizer can belong to. */
export type VisualizedNet = SDCPN | Component;

/** The values of a net's parameters, by name. */
export type NetParameterValues = Readonly<Record<string, number | boolean>>;

/** A state of a net to draw, or why it cannot be drawn. */
export type NetState =
  | {
      readonly ok: true;
      /** Every place by name, with its count and its tokens: what the code reads as `places`. */
      readonly places: ViewPlaces;
      readonly parameters: NetParameterValues;
    }
  | { readonly ok: false; readonly message: string };

/**
 * Reads the state of `net` for a frame. Without a frame the places hold the
 * initial marking. A later place of the same name wins, as it does where the
 * code is checked.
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
  const { extensions } = use(SDCPNContext);
  const { initialMarking, parameterValues } = use(SimulationContext);
  const rootDefaults = useDefaultParameterValues();
  const stateIndex = useCompositionStateIndex();

  const instanceValues =
    path === null || path.length === 0
      ? null
      : stateIndex.instanceParameterValues(path);
  const parameters: NetParameterValues =
    path?.length === 0
      ? mergeParameterValues(parameterValues, rootDefaults)
      : (instanceValues ??
        (extensions.parameters
          ? deriveDefaultParameterValues(net.parameters)
          : {}));

  return (frameReader) => {
    const places = createUserKeyedRecord<ViewPlaces[string]>();
    for (const place of net.places) {
      const placeType =
        extensions.colors && place.colorId
          ? (net.types.find((type) => type.id === place.colorId) ?? null)
          : null;
      const tokens =
        path === null
          ? []
          : readPlaceTokens({
              place,
              placeType,
              stateId: stateIndex.flatPlaceId(path, place.id),
              frameReader,
              initialMarking,
            });
      if (tokens === null) {
        return {
          ok: false,
          message: `${place.name} holds more than ${maxCountedTokens.toLocaleString("en-US")} tokens, too many to draw.`,
        };
      }
      places[place.name] = { count: tokens.length, tokens };
    }
    return { ok: true, places, parameters };
  };
};
