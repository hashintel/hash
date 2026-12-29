import type { HirVisualizerContext } from "@hashintel/petrinaut-core";

/**
 * The part of a cache key that stands for the context visualizer code is
 * compiled in. Two contexts of one key type the code alike.
 *
 * A net's context has its places share the attributes of their type, so the
 * key writes each list of attributes once and has a place name its list by
 * position. Written out for each place, a small net with many places of one
 * large type would need a longer text than a string can hold.
 */
export const visualizerContextKey = (context: HirVisualizerContext): string => {
  if (context.subject !== "net") {
    return JSON.stringify(context);
  }
  const positions = new Map<
    (typeof context.places)[number]["elements"],
    number
  >();
  const places = context.places.map(({ name, elements }) => {
    const position = positions.get(elements) ?? positions.size;
    positions.set(elements, position);
    return [name, position];
  });
  return JSON.stringify([context.parameters, [...positions.keys()], places]);
};
