/**
 * Pure helpers behind the editing of enum values: the name a typed text
 * becomes, the name a fresh value starts with, and the values after one is
 * added, renamed, moved or removed.
 */

import {
  formatEntityName,
  generatePetrinautId,
  type EnumValue,
} from "@hashintel/petrinaut-core";

/**
 * The name a typed text becomes: its words in lower case, joined by
 * underscores, as code writes the value. Empty text stays empty.
 */
export const enumValueNameOf = (text: string): string =>
  text.trim() === "" ? "" : formatEntityName("typeElement", text);

/** `value_1`, or the first such name the enum does not have yet. */
export const nextEnumValueName = (
  values: readonly Pick<EnumValue, "name">[],
): string => {
  const taken = new Set(values.map(({ name }) => name));
  let index = 1;
  while (taken.has(`value_${index}`)) {
    index += 1;
  }
  return `value_${index}`;
};

/**
 * `values` followed by one value for each name `text` lists, separated by
 * commas, that the enum does not have yet. The same array content when the
 * text names nothing new.
 */
export const withAddedEnumValues = (
  values: readonly EnumValue[],
  text: string,
): EnumValue[] => {
  const taken = new Set(values.map(({ name }) => name));
  const added: EnumValue[] = [];
  for (const name of text.split(",").map(enumValueNameOf)) {
    if (name !== "" && !taken.has(name)) {
      taken.add(name);
      added.push({ id: generatePetrinautId(), name });
    }
  }
  return [...values, ...added];
};

/** `values` without the value `valueId`. An enum keeps its last value. */
export const withoutEnumValue = (
  values: readonly EnumValue[],
  valueId: string,
): EnumValue[] =>
  values.length <= 1
    ? [...values]
    : values.filter((value) => value.id !== valueId);

/**
 * Why `text` cannot become the name of the value `valueId`: it is empty, or
 * another value of the enum already has the name it becomes. `null` when
 * the name can be committed.
 */
export const enumValueNameError = (
  values: readonly Pick<EnumValue, "id" | "name">[],
  valueId: string,
  text: string,
): string | null => {
  const name = enumValueNameOf(text);
  if (name === "") {
    return "A value needs a name";
  }
  return values.some((value) => value.id !== valueId && value.name === name)
    ? `Another value is already named ${name}`
    : null;
};

/** `values` with the value `valueId` changed by `patch`. */
export const withEnumValue = (
  values: readonly EnumValue[],
  valueId: string,
  patch: Partial<Omit<EnumValue, "id">>,
): EnumValue[] =>
  values.map((value) => {
    if (value.id !== valueId) {
      return value;
    }
    const { title, ...rest } = { ...value, ...patch };
    return title === undefined || title.trim() === ""
      ? rest
      : { ...rest, title: title.trim() };
  });

/** `values` with the value at `from` moved to `to`. */
export const moveEnumValue = (
  values: readonly EnumValue[],
  from: number,
  to: number,
): EnumValue[] => {
  const moved = values[from];
  if (moved === undefined || to < 0 || to >= values.length) {
    return [...values];
  }
  const rest = values.filter((_, index) => index !== from);
  return [...rest.slice(0, to), moved, ...rest.slice(to)];
};
