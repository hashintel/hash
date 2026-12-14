import type {
  Color,
  ColorElement,
  Component,
  EnumDefinition,
  EnumValue,
  ID,
} from "../types/sdcpn";

const NO_VALUES: EnumValue[] = [];

/**
 * The values of an enum attribute: its own, or those of the enum it names
 * among `enums`. None when that enum is missing, and none for an attribute
 * of another type.
 */
export const enumValuesOf = (
  element: Pick<ColorElement, "type" | "values" | "enumId">,
  enums: readonly Pick<EnumDefinition, "id" | "values">[] | undefined,
): EnumValue[] => {
  if (element.type !== "enum") {
    return NO_VALUES;
  }
  if (element.enumId === undefined) {
    return element.values ?? NO_VALUES;
  }
  return (
    enums?.find((candidate) => candidate.id === element.enumId)?.values ??
    NO_VALUES
  );
};

/** The attributes of `types` that take their values from the enum `enumId`. */
export const elementsOfEnum = (
  types: readonly Pick<Color, "id" | "elements">[],
  enumId: ID,
): { typeId: ID; element: ColorElement }[] =>
  types.flatMap((type) =>
    type.elements
      .filter((element) => element.enumId === enumId)
      .map((element) => ({ typeId: type.id, element })),
  );

type Enums = readonly Pick<EnumDefinition, "id" | "values">[] | undefined;

/** The last result of `inlineEnumsOf` for each array of types. */
const lastInlined = new WeakMap<Color[], { enums: Enums; inlined: Color[] }>();

const linked = (element: ColorElement): boolean => element.enumId !== undefined;

const inlineLinked = (types: Color[], enums: Enums): Color[] => {
  const valuesByEnumId = new Map(
    (enums ?? []).map((definition) => [definition.id, definition.values]),
  );
  return types.map((type) =>
    type.elements.some(linked)
      ? {
          ...type,
          elements: type.elements.map((element) => {
            if (element.enumId === undefined) {
              return element;
            }
            const { enumId, ...rest } = element;
            return { ...rest, values: valuesByEnumId.get(enumId) ?? NO_VALUES };
          }),
        }
      : type,
  );
};

/**
 * `types` as code that computes reads them: every attribute that named an
 * enum lists its values itself. The `values` array is the enum's own, not a
 * copy, so what is cached per array (see `typePolicyOf`) is shared by the
 * attributes of one enum.
 *
 * Returns the same array when no attribute names an enum, and the same
 * result for the same two arrays: a caller that selects the types of a
 * document it holds gets one array until the types or the enums change.
 */
export const inlineEnumsOf = (types: Color[], enums: Enums): Color[] => {
  if (!types.some((type) => type.elements.some(linked))) {
    return types;
  }
  const last = lastInlined.get(types);
  if (last && last.enums === enums) {
    return last.inlined;
  }
  const inlined = inlineLinked(types, enums);
  lastInlined.set(types, { enums, inlined });
  return inlined;
};

/**
 * A net as code that computes reads it: `inlineEnumsOf` over its types and
 * over the types of each of its components, each against its own enums.
 * Returns the same net when nothing changes.
 *
 * The simulation, the compiler and the language service call this on the net
 * they are given, so that an attribute's values are on the attribute
 * wherever they read one. The editor and the file format keep the link.
 */
export const inlineEnums = <
  Net extends {
    types: Color[];
    enums?: EnumDefinition[];
    components?: (Pick<Component, "types" | "enums"> & object)[];
  },
>(
  net: Net,
): Net => {
  const types = inlineEnumsOf(net.types, net.enums);
  const components = net.components?.map((component) => {
    const componentTypes = inlineEnumsOf(component.types, component.enums);
    return componentTypes === component.types
      ? component
      : { ...component, types: componentTypes };
  });
  const componentsChanged =
    components?.some(
      (component, index) => component !== net.components?.[index],
    ) ?? false;
  if (types === net.types && !componentsChanged) {
    return net;
  }
  return { ...net, types, ...(components ? { components } : {}) };
};
