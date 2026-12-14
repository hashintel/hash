import type { Color, EnumDefinition, ID, SDCPN } from "../types/sdcpn";

/** What is wrong with an enum of a net, and where. */
export type EnumProblem = {
  /** The component the enum or the type belongs to, or `null` for the root net. */
  componentId: ID | null;
  /** The enum at fault, when the problem is on one. */
  enumId?: ID;
  /** The type of the attribute at fault, when the problem is on one. */
  typeId?: ID;
  /** The attribute at fault, when the problem is on one. */
  elementId?: ID;
  message: string;
};

type CheckedNet = {
  types: Color[];
  enums?: EnumDefinition[];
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

const checkNet = (net: CheckedNet, componentId: ID | null): EnumProblem[] => {
  const problems: EnumProblem[] = [];
  const enumIds = new Set((net.enums ?? []).map(({ id }) => id));

  for (const definition of net.enums ?? []) {
    for (const message of checkValues(
      definition.values,
      `The enum \`${definition.name}\``,
    )) {
      problems.push({ componentId, enumId: definition.id, message });
    }
  }

  for (const type of net.types) {
    for (const element of type.elements) {
      const at = { componentId, typeId: type.id, elementId: element.id };
      const subject = `\`${type.name}.${element.name}\``;
      const hasSource =
        element.values !== undefined || element.enumId !== undefined;
      if (element.type !== "enum") {
        if (hasSource) {
          problems.push({
            ...at,
            message: `${subject} is not an enum, so it cannot list values or name an enum.`,
          });
        }
        continue;
      }
      if (element.values !== undefined && element.enumId !== undefined) {
        problems.push({
          ...at,
          message: `${subject} lists its own values and names an enum: it can do one of the two.`,
        });
      } else if (element.values !== undefined) {
        for (const message of checkValues(element.values, subject)) {
          problems.push({ ...at, message });
        }
      } else if (element.enumId === undefined) {
        problems.push({
          ...at,
          message: `${subject} is an enum without values: it lists none and names no enum.`,
        });
      } else if (!enumIds.has(element.enumId)) {
        problems.push({
          ...at,
          enumId: element.enumId,
          message: `${subject} takes its values from an enum the net does not have.`,
        });
      }
    }
  }
  return problems;
};

/**
 * Every enum of a document that cannot stand, in the root net and in each
 * component: an enum without values or with a value listed twice, an
 * attribute that says where its values come from in two ways or in none, and
 * one that names an enum its net does not have.
 *
 * The schemas accept each of these shapes on its own, so that the update of
 * one field is a valid edit. This is the check of the whole.
 */
export const checkEnums = (
  sdcpn: Pick<SDCPN, "types" | "enums" | "components">,
): EnumProblem[] => [
  ...checkNet(sdcpn, null),
  ...(sdcpn.components ?? []).flatMap((component) =>
    checkNet(component, component.id),
  ),
];
