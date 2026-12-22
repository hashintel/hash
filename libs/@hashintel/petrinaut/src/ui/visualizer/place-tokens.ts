import {
  coerceTokenAttributeValue,
  createUserKeyedRecord,
  defaultTokenAttributeValue,
  getOwn,
} from "@hashintel/petrinaut-core";

import type {
  InitialMarking,
  SimulationFrameReader,
} from "../../react/simulation/context";
import type { Color, Place, TokenRecord } from "@hashintel/petrinaut-core";

/** The token of a place with no type: it carries no attribute. */
const plainToken: TokenRecord = Object.freeze(
  createUserKeyedRecord<TokenRecord[string]>(),
);

/**
 * The most tokens one picture is drawn from, of a place or of all the places
 * of a net together. A count costs the engine nothing to hold, and a
 * visualizer is handed one record per token, so a larger one would freeze the
 * tab. It is the ceiling `range()` has, for the same reason.
 */
export const maxCountedTokens = 1_000_000;

/** What the tokens of one place are read from, for the frame being shown. */
interface PlaceTokenSource {
  place: Place;
  placeType: Color | null;
  /**
   * The place of the run that holds the tokens: the place's own id in the
   * root net, and the flat place of a place inside a component instance (see
   * `CompositionStateIndex.flatPlaceId`).
   */
  stateId: string;
  /** The current frame of a run, `null` before one. */
  frameReader: SimulationFrameReader | null;
  initialMarking: InitialMarking;
}

/** Whether the tokens of a type carry something: else the place holds a count. */
const carriesAttributes = (placeType: Color | null): placeType is Color =>
  placeType !== null && placeType.elements.length > 0;

/**
 * A count of the state as a number of tokens: none where it is negative or
 * not a number. The counts of a net's places are added up and held to a
 * ceiling, and a `NaN` or a negative one would let the others past it.
 */
const tokensOf = (count: number): number => (count > 0 ? Math.floor(count) : 0);

/** How many tokens `readPlaceTokens` gives, without making any. */
export const countPlaceTokens = ({
  placeType,
  stateId,
  frameReader,
  initialMarking,
}: PlaceTokenSource): number => {
  if (frameReader) {
    return tokensOf(frameReader.getPlaceTokenCount(stateId));
  }
  const marking = initialMarking[stateId];
  if (Array.isArray(marking)) {
    return marking.length;
  }
  return typeof marking === "number" && !carriesAttributes(placeType)
    ? tokensOf(marking)
    : 0;
};

/**
 * A place's tokens for the frame being shown: the current frame of a run, or
 * the initial marking before one. A place whose tokens carry nothing, for
 * want of a type or of an element in it, holds a count, so its tokens are
 * that many records with no attribute: `tokens.length` reads the count, and
 * `tokens.map` draws one mark per token. The caller holds the count to
 * `maxCountedTokens` first, with `countPlaceTokens`.
 *
 * Marking records may hold uuid values as at-rest strings; they are coerced
 * to runtime token values (uuid → bigint) as the engine would. Total per
 * element: a stored value that no longer converts (e.g. legacy data
 * predating a schema edit) falls back to the element's default instead of
 * crashing the panel.
 */
export const readPlaceTokens = (source: PlaceTokenSource): TokenRecord[] => {
  const { place, placeType, stateId, frameReader, initialMarking } = source;

  // A frame keeps the count of such a place and no token to read.
  if (!carriesAttributes(placeType)) {
    return new Array<TokenRecord>(countPlaceTokens(source)).fill(plainToken);
  }
  if (frameReader) {
    return frameReader.getPlaceTokens(
      stateId === place.id ? place : { ...place, id: stateId },
    );
  }
  const marking = initialMarking[stateId];
  if (!Array.isArray(marking)) {
    return [];
  }
  return marking.map((token) => {
    const coerced: TokenRecord = createUserKeyedRecord();
    for (const element of placeType.elements) {
      try {
        coerced[element.name] = coerceTokenAttributeValue(
          element,
          getOwn(token, element.name),
          `Initial marking for place ${place.name}`,
        );
      } catch {
        coerced[element.name] = defaultTokenAttributeValue(element.type);
      }
    }
    return coerced;
  });
};
