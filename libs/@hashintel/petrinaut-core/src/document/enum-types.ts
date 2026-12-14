import type {
  Color,
  ColorElement,
  Component,
  EnumValue,
  ID,
} from "../types/sdcpn";

/**
 * Whether a type is an enum type: it lists `values` an attribute can take,
 * where a token type lists `elements`.
 */
export const isEnumType = (type: Pick<Color, "values">): boolean =>
  type.values !== undefined;

/** The types of a net that colour places: every type but the enum types. */
export const tokenTypesOf = <Type extends Pick<Color, "values">>(
  types: readonly Type[],
): Type[] => types.filter((type) => !isEnumType(type));

/** The enum types of a net, which its attributes can name. */
export const enumTypesOf = <Type extends Pick<Color, "values">>(
  types: readonly Type[],
): Type[] => types.filter(isEnumType);

const NO_VALUES: EnumValue[] = [];

/**
 * The values of an enum attribute: its own, or those of the enum type it
 * names among `types`. None when that type is missing, and none for an
 * attribute of another type.
 */
export const enumValuesOf = (
  element: Pick<ColorElement, "type" | "values" | "enumTypeId">,
  types: readonly Pick<Color, "id" | "values">[],
): EnumValue[] => {
  if (element.type !== "enum") {
    return NO_VALUES;
  }
  if (element.enumTypeId === undefined) {
    return element.values ?? NO_VALUES;
  }
  return (
    types.find((type) => type.id === element.enumTypeId)?.values ?? NO_VALUES
  );
};

/** The attributes of `types` that take their values from the enum type `enumTypeId`. */
export const elementsOfEnumType = (
  types: readonly Pick<Color, "id" | "elements">[],
  enumTypeId: ID,
): { typeId: ID; element: ColorElement }[] =>
  types.flatMap((type) =>
    type.elements
      .filter((element) => element.enumTypeId === enumTypeId)
      .map((element) => ({ typeId: type.id, element })),
  );

/**
 * `types` as code that computes reads them: without the enum types, and with
 * every attribute that named one listing its values itself. The `values`
 * array is the enum type's own, not a copy, so what is cached per array (see
 * `typePolicyOf`) is shared by the attributes of one enum type.
 *
 * Returns the same array when it holds no enum type and no attribute names
 * one.
 */
export const inlineEnumTypesOf = (types: Color[]): Color[] => {
  const valuesByEnumTypeId = new Map<ID, EnumValue[]>();
  let linked = false;
  for (const type of types) {
    if (type.values !== undefined) {
      valuesByEnumTypeId.set(type.id, type.values);
    }
    linked ||= type.elements.some(
      (element) => element.enumTypeId !== undefined,
    );
  }
  if (valuesByEnumTypeId.size === 0 && !linked) {
    return types;
  }
  return tokenTypesOf(types).map((type) =>
    type.elements.some((element) => element.enumTypeId !== undefined)
      ? {
          ...type,
          elements: type.elements.map((element) => {
            if (element.enumTypeId === undefined) {
              return element;
            }
            const { enumTypeId, ...rest } = element;
            return {
              ...rest,
              values: valuesByEnumTypeId.get(enumTypeId) ?? NO_VALUES,
            };
          }),
        }
      : type,
  );
};

/**
 * A net as code that computes reads it: `inlineEnumTypesOf` over its types
 * and over the types of each of its components, each in its own scope.
 * Returns the same net when nothing changes.
 *
 * The simulation, the compiler and the language service call this on the net
 * they are given, so that an attribute's values are on the attribute
 * wherever they read one. The editor and the file format keep the enum types.
 */
export const inlineEnumTypes = <
  Net extends {
    types: Color[];
    components?: (Pick<Component, "types"> & object)[];
  },
>(
  net: Net,
): Net => {
  const types = inlineEnumTypesOf(net.types);
  const components = net.components?.map((component) => {
    const componentTypes = inlineEnumTypesOf(component.types);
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
