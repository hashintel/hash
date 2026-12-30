import type {
  EventSimulation,
  FindSpeedLimitSpans,
  SpeedLimitSpan,
} from "@hashintel/petrinaut-core";

/** The stretches over which one place holds a token, in time order. */
type PlaceSpans = {
  readonly placeId: string;
  readonly speed: number;
  readonly starts: number[];
  /** `Infinity` for a stretch the run has not ended yet. */
  readonly ends: number[];
};

/** The first index of `ends` at or after `time`. */
const firstEndingAtOrAfter = (ends: readonly number[], time: number) => {
  let low = 0;
  let high = ends.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (ends[middle]! < time) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
};

/**
 * The stretches of `simulation` that play crosses slowly: each while a place
 * of `limits`, a speed by run place id, holds a token.
 *
 * The events are read once, and only as far as a lookup asks: the run grows
 * while it plays, and a lookup near the start reads none of what lies past it.
 */
export const createSpeedLimitSpans = (
  simulation: Pick<
    EventSimulation,
    "getEvent" | "getEventState" | "findEventIndexAt"
  >,
  limits: ReadonlyMap<string, number>,
): FindSpeedLimitSpans => {
  const places: PlaceSpans[] = [...limits].map(([placeId, speed]) => ({
    placeId,
    speed,
    starts: [],
    ends: [],
  }));
  /** The last event read; -1 before the first. */
  let read = -1;

  const readUpTo = (time: number) => {
    const last = simulation.findEventIndexAt(time);
    for (let index = read + 1; index <= last; index++) {
      const event = simulation.getEvent(index);
      const state = simulation.getEventState(index);
      if (!event || !state) {
        return;
      }
      for (const place of places) {
        const holds = state.getPlaceTokenCount(place.placeId) > 0;
        const open = place.ends.at(-1) === Infinity;
        if (holds && !open) {
          place.starts.push(event.time);
          place.ends.push(Infinity);
        } else if (!holds && open) {
          if (place.starts.at(-1) === event.time) {
            // The token came and went at one time: no view shows it.
            place.starts.pop();
            place.ends.pop();
          } else {
            place.ends[place.ends.length - 1] = event.time;
          }
        }
      }
      read = index;
    }
  };

  return function* find(from, to): Generator<SpeedLimitSpan> {
    readUpTo(to);
    for (const place of places) {
      for (
        let index = firstEndingAtOrAfter(place.ends, from);
        index < place.starts.length && place.starts[index]! <= to;
        index++
      ) {
        yield {
          start: place.starts[index]!,
          end: place.ends[index]!,
          speed: place.speed,
        };
      }
    }
  };
};
