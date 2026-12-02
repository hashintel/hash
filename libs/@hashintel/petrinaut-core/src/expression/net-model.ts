/** The model an expression of a net is written against. */
import { readMetricExpression } from "./metric-code";

import type { InitialMarking, InitialPlaceMarking } from "../simulation/api";
import type { ColorElementType, SDCPN } from "../types/sdcpn";
import type { ExpressionModel } from "./model";

type TokenAttribute = NonNullable<
  ExpressionModel["places"][number]["attributes"]
>[number];

/** The attributes an expression can read: numbers and conditions. */
const attributeTypes: Partial<
  Record<ColorElementType, TokenAttribute["type"]>
> = { real: "number", integer: "number", boolean: "boolean" };

const countOf = (marking: InitialPlaceMarking | undefined): number => {
  if (marking === undefined) {
    return 0;
  }
  return typeof marking === "number" ? marking : marking.length;
};

/**
 * The names an expression of the root net reads: its places with the
 * attributes of their tokens, its parameters and its metrics. With a marking
 * each place has the tokens it holds there and each parameter its default,
 * so an expression has a value; without one only the names are known.
 */
export const expressionModelOfNet = (
  net: Pick<SDCPN, "places" | "types" | "parameters" | "metrics">,
  marking?: InitialMarking,
): ExpressionModel => {
  const tokenTypes = new Map(net.types.map((type) => [type.id, type.elements]));
  return {
    places: net.places.map((place) => {
      const attributes = (
        place.colorId === null ? [] : (tokenTypes.get(place.colorId) ?? [])
      ).flatMap(({ name, type }): TokenAttribute[] => {
        const read = attributeTypes[type];
        return read ? [{ name, type: read }] : [];
      });
      const shape =
        attributes.length === 0
          ? { name: place.name }
          : { name: place.name, attributes };
      if (marking === undefined) {
        return shape;
      }
      const placeMarking = marking[place.id];
      const count = countOf(placeMarking);
      if (attributes.length === 0) {
        return { ...shape, count };
      }
      return {
        ...shape,
        count,
        tokens: Array.isArray(placeMarking)
          ? placeMarking.map((token) =>
              Object.fromEntries(
                attributes.flatMap<[string, number | boolean]>(({ name }) => {
                  const value = token[name];
                  return typeof value === "number" || typeof value === "boolean"
                    ? [[name, value]]
                    : [];
                }),
              ),
            )
          : null,
      };
    }),
    parameters: net.parameters.map((parameter) => {
      if (marking === undefined) {
        return { variableName: parameter.variableName };
      }
      const value = Number(parameter.defaultValue);
      return {
        variableName: parameter.variableName,
        value: Number.isFinite(value) ? value : null,
      };
    }),
    metrics: (net.metrics ?? []).map((metric) => {
      const kept = readMetricExpression(metric.code);
      return {
        name: metric.name,
        expression: kept?.text ?? null,
        ...(kept ? { dialect: kept.dialect } : {}),
      };
    }),
  };
};
