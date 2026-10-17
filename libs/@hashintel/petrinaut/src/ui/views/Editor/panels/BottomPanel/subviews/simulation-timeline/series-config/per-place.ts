import { DEFAULT_COLORS } from "../default-colors";

import type { TimelineSeriesConfig } from "../types";
import type { Color, Place } from "@hashintel/petrinaut-core";

/**
 * Builds the default per-place timeline view.
 *
 * Each place becomes one series, colored from its token type when available,
 * and each frame contributes the current token count for that place.
 *
 * Without a token type the place takes the next palette colour, so the lines
 * of the one-chart views stay apart; a split lane passes `fallbackColor` to
 * draw such places in neutral grey instead, since the lane's colour then
 * means "token type" and nothing else.
 */
export function buildPerPlaceSeriesConfig(args: {
  places: Place[];
  types: Color[];
  fallbackColor?: string;
}): TimelineSeriesConfig {
  const { places, types, fallbackColor } = args;
  const placeIds = places.map((place) => place.id);

  return {
    series: places.map((place, index) => {
      const tokenType = types.find((type) => type.id === place.colorId);

      return {
        seriesId: place.id,
        seriesName: place.name,
        color:
          tokenType?.displayColor ??
          fallbackColor ??
          DEFAULT_COLORS[index % DEFAULT_COLORS.length]!,
      };
    }),
    extract: (frame, seriesIdx) => {
      const id = placeIds[seriesIdx];
      return id ? frame.getPlaceTokenCount(id) : 0;
    },
  };
}
