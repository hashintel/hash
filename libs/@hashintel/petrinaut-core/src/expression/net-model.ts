/** The model an expression of a net is written against. */
import { getParameterValueError } from "../document/parameter-values";
import { TYPE_POLICIES } from "../tokens/type-policies";
import { getOwn } from "../validation/record-keys";
import { metricExpressionOf } from "./metric-source";

import type { InitialMarking, InitialPlaceMarking } from "../simulation/api";
import type { ID } from "../types/sdcpn";
import type { ExpressionModel } from "./model";

type TokenAttribute = NonNullable<
  ExpressionModel["places"][number]["attributes"]
>[number];

/** An element of a token type that an expression can read: a number, a condition or a text. */
type ReadableElement = {
  name: string;
  type: "real" | "integer" | "boolean" | "string";
};

/** What an expression reads an element of each type as. */
const attributeTypes = {
  real: "number",
  integer: "number",
  boolean: "boolean",
  string: "text",
} as const satisfies Record<ReadableElement["type"], TokenAttribute["type"]>;

const isReadable = (element: {
  name: string;
  type?: string;
}): element is ReadableElement =>
  element.type === "real" ||
  element.type === "integer" ||
  element.type === "boolean" ||
  element.type === "string";

/** How many tokens a marking gives a place: none where it gives it no marking. */
const markingCount = (marking: InitialPlaceMarking | undefined): number => {
  if (marking === undefined) {
    return 0;
  }
  return typeof marking === "number" ? marking : marking.length;
};

/**
 * The value a simulation gives an attribute of a token from what a marking
 * holds for it: the default of its type where the marking holds none, and an
 * integer rounded. Null for what no simulation starts from.
 */
const attributeValue = (
  { name, type }: ReadableElement,
  held: unknown,
): number | boolean | string | null => {
  const policy = TYPE_POLICIES[type];
  try {
    const value = policy.coerce(held ?? policy.defaultValue, name);
    return typeof value === "number" ||
      typeof value === "boolean" ||
      typeof value === "string"
      ? value
      : null;
  } catch {
    return null;
  }
};

/**
 * The default of a parameter as the value a simulation starts from, or null
 * for a text no simulation starts from. A type that is neither boolean nor
 * integer is read as a real, as the model reads it as a number.
 */
const defaultOf = (
  type: string | undefined,
  written: string | undefined,
): number | boolean | null => {
  const valueType = type === "boolean" || type === "integer" ? type : "real";
  if (
    written === undefined ||
    getParameterValueError(valueType, written) !== null
  ) {
    return null;
  }
  return valueType === "boolean" ? written === "true" : Number(written);
};

/**
 * As much of a net as its expressions read. A document that is still being
 * loaded fits it, with its lists not yet filled in.
 */
export type ExpressionNet = {
  places: readonly { id: ID; name: string; colorId?: ID | null }[];
  types?: readonly {
    id: ID;
    elements: readonly { name: string; type?: string }[];
  }[];
  parameters?: readonly {
    name: string;
    type?: string;
    defaultValue?: string;
  }[];
  metrics?: readonly { name: string; expression?: string; code?: string }[];
};

/**
 * The names an expression of the root net reads, each the `name` of what it
 * reads: its places with the attributes of their tokens, its parameters and
 * its metrics. With a marking each place has the tokens it holds there and each
 * parameter its default, so an expression has a value; without one only the
 * names are known.
 *
 * The values are the ones a simulation starts from. An attribute a token
 * leaves out has the default of its type, and an integer is rounded. What no
 * simulation starts from is unknown: an attribute or a default that is no
 * value of its type.
 */
export const expressionModelOfNet = (
  net: ExpressionNet,
  marking?: InitialMarking,
): ExpressionModel => {
  // What an expression reads of a token type is listed once, and every place
  // of the type has that one list: a net of many places of one type of many
  // attributes is then no larger as a model than as a net.
  const tokenTypes = new Map(
    (net.types ?? []).map((type) => {
      const elements = type.elements.filter(isReadable);
      const attributes = elements.map((element): TokenAttribute => ({
        name: element.name,
        type: attributeTypes[element.type],
      }));
      return [type.id, { elements, attributes }];
    }),
  );
  const untyped: {
    elements: ReadableElement[];
    attributes: TokenAttribute[];
  } = { elements: [], attributes: [] };
  return {
    places: net.places.map((place) => {
      const { elements, attributes } =
        (place.colorId == null ? undefined : tokenTypes.get(place.colorId)) ??
        untyped;
      const shape =
        attributes.length === 0
          ? { name: place.name }
          : { name: place.name, attributes };
      if (marking === undefined) {
        return shape;
      }
      const placeMarking = getOwn(marking, place.id);
      const count = markingCount(placeMarking);
      if (attributes.length === 0) {
        return { ...shape, count };
      }
      return {
        ...shape,
        count,
        tokens: Array.isArray(placeMarking)
          ? placeMarking.map((token) =>
              Object.fromEntries(
                elements.flatMap<[string, number | boolean | string]>(
                  (element) => {
                    const value = attributeValue(
                      element,
                      getOwn(token, element.name),
                    );
                    return value === null ? [] : [[element.name, value]];
                  },
                ),
              ),
            )
          : null,
      };
    }),
    parameters: (net.parameters ?? []).map((parameter) => {
      const { name, defaultValue } = parameter;
      const type = parameter.type === "boolean" ? "boolean" : "number";
      return marking === undefined
        ? { name, type }
        : { name, type, value: defaultOf(parameter.type, defaultValue) };
    }),
    metrics: (net.metrics ?? []).map((metric) => ({
      name: metric.name,
      expression: metricExpressionOf(metric),
    })),
  };
};
