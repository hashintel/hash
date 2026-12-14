import type { Color, ID, Place, SDCPN } from "../types/sdcpn";

/** What is wrong with an enum of a net, and where. */
export type EnumTypeProblem = {
  /** The component the type belongs to, or `null` for the root net. */
  componentId: ID | null;
  typeId: ID;
  /** The attribute at fault, when the problem is on one. */
  elementId?: ID;
  /** The place at fault, when the problem is on one. */
  placeId?: ID;
  message: string;
};

type CheckedNet = {
  types: Color[];
  places: Pick<Place, "id" | "name" | "colorId">[];
};

const repeatedNames = (values: readonly { name: string }[]): string[] => {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const { name } of values) {
    (seen.has(name) ? repeated : seen).add(name);
  }
  return [...repeated];
};

const checkValues = (
  values: readonly { name: string }[],
  subject: string,
): string[] => [
  ...(values.length === 0 ? [`${subject} lists no value.`] : []),
  ...repeatedNames(values).map(
    (name) => `${subject} lists the value \`${name}\` more than once.`,
  ),
];

const checkNet = (
  net: CheckedNet,
  componentId: ID | null,
): EnumTypeProblem[] => {
  const problems: EnumTypeProblem[] = [];
  const typeById = new Map(net.types.map((type) => [type.id, type]));

  for (const type of net.types) {
    const at = { componentId, typeId: type.id };
    if (type.values !== undefined) {
      const subject = `The enum type \`${type.name}\``;
      for (const message of checkValues(type.values, subject)) {
        problems.push({ ...at, message });
      }
      if (type.elements.length > 0) {
        problems.push({
          ...at,
          message: `${subject} lists values, so it cannot also have dimensions.`,
        });
      }
    }

    for (const element of type.elements) {
      const elementAt = { ...at, elementId: element.id };
      const subject = `\`${type.name}.${element.name}\``;
      const hasSource =
        element.values !== undefined || element.enumTypeId !== undefined;
      if (element.type !== "enum") {
        if (hasSource) {
          problems.push({
            ...elementAt,
            message: `${subject} is not an enum, so it cannot list values or name an enum type.`,
          });
        }
        continue;
      }
      if (element.values !== undefined && element.enumTypeId !== undefined) {
        problems.push({
          ...elementAt,
          message: `${subject} lists its own values and names an enum type: it can do one of the two.`,
        });
      } else if (element.values !== undefined) {
        for (const message of checkValues(element.values, subject)) {
          problems.push({ ...elementAt, message });
        }
      } else if (element.enumTypeId === undefined) {
        problems.push({
          ...elementAt,
          message: `${subject} is an enum without values: it lists none and names no enum type.`,
        });
      } else {
        const named = typeById.get(element.enumTypeId);
        if (named?.values === undefined) {
          problems.push({
            ...elementAt,
            message: named
              ? `${subject} takes its values from \`${named.name}\`, which is not an enum type.`
              : `${subject} takes its values from an enum type the net does not have.`,
          });
        }
      }
    }
  }

  for (const place of net.places) {
    const type = place.colorId ? typeById.get(place.colorId) : undefined;
    if (type?.values !== undefined) {
      problems.push({
        componentId,
        typeId: type.id,
        placeId: place.id,
        message: `The place \`${place.name}\` has the enum type \`${type.name}\` as its token type. An enum type is the type of an attribute, not of a token.`,
      });
    }
  }
  return problems;
};

/**
 * Every enum of a document that cannot stand, in the root net and in each
 * component: an enum without values or with a value listed twice, an
 * attribute that says where its values come from in two ways or in none, one
 * that names an enum type its net does not have, an enum type that also has
 * dimensions, and a place coloured by an enum type.
 *
 * The schemas accept each of these shapes on its own, so that the update of
 * one field is a valid edit. This is the check of the whole.
 */
export const checkEnumTypes = (
  sdcpn: Pick<SDCPN, "types" | "places" | "components">,
): EnumTypeProblem[] => [
  ...checkNet(sdcpn, null),
  ...(sdcpn.components ?? []).flatMap((component) =>
    checkNet(component, component.id),
  ),
];
