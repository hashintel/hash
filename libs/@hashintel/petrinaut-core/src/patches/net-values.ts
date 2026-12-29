/**
 * How the patches read a net: as plain JSON values, with the items of a list
 * found by the key each goes by.
 */
import { getArcEndpointKey } from "../document/arc-endpoints";

import type { ArcEndpoint } from "../types/sdcpn";

export type Container = Record<string, unknown> | unknown[];

export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The place or port an arc or a member of a fusion is attached to. */
const endpointOf = (item: Record<string, unknown>): ArcEndpoint | null => {
  const { placeId, componentInstanceId, portPlaceId } = isObject(item.endpoint)
    ? item.endpoint
    : item;
  if (typeof placeId === "string") {
    return { kind: "place", placeId };
  }
  return typeof componentInstanceId === "string" &&
    typeof portPlaceId === "string"
    ? { kind: "componentPort", componentInstanceId, portPlaceId }
    : null;
};

/**
 * The key an item of a list goes by: its `id`, or what it points at for an
 * item that has none, which is an arc, a member of a fusion or a term of a
 * place's dynamics. `null` for an item with neither, such as a row of tokens.
 */
export const keyOf = (item: unknown): string | null => {
  if (!isObject(item)) {
    return null;
  }
  if (typeof item.id === "string") {
    return item.id;
  }
  if (typeof item.differentialEquationId === "string") {
    return item.differentialEquationId;
  }
  const endpoint = endpointOf(item);
  return endpoint === null ? null : getArcEndpointKey(endpoint);
};

/** The key of each item, or `null` where an item has none of its own. */
export const keysOf = (list: readonly unknown[]): string[] | null => {
  const keys = new Set<string>();
  for (const item of list) {
    const key = keyOf(item);
    if (key === null || keys.has(key)) {
      return null;
    }
    keys.add(key);
  }
  return [...keys];
};

/**
 * Where in `container` one part of a path leads: the key of an object, or
 * the position of an item. `null` where a list has no such item.
 */
export const positionOf = (
  container: Container,
  part: string | number,
): string | number | null => {
  if (!Array.isArray(container)) {
    return part;
  }
  if (typeof part === "number") {
    return part < container.length ? part : null;
  }
  const index = container.findIndex((item) => keyOf(item) === part);
  return index === -1 ? null : index;
};

/** What `container` holds at a position. */
export const valueAt = (
  container: Container,
  position: string | number,
): unknown => (container as Record<string | number, unknown>)[position];
