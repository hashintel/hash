/**
 * Pure helpers behind the editing of enum values: the name a typed text
 * becomes, the name a fresh value starts with, the text that lists the
 * values of an attribute, and the values such a text gives back.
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

/** The values as one text, in order: `idle, busy, down`. */
export const enumValuesText = (
  values: readonly Pick<EnumValue, "name">[],
): string => values.map(({ name }) => name).join(", ");

/** The names a comma-separated text lists, each as the name it becomes. */
const namesOfText = (text: string): string[] =>
  text
    .split(",")
    .map(enumValueNameOf)
    .filter((name) => name !== "");

/**
 * Why `text` cannot be the values of an enum: it lists none, or one twice.
 * `null` when it can be committed.
 */
export const enumValuesTextError = (text: string): string | null => {
  const names = namesOfText(text);
  if (names.length === 0) {
    return "An enum needs at least one value";
  }
  const repeated = names.find((name, index) => names.indexOf(name) !== index);
  return repeated === undefined ? null : `${repeated} is listed twice`;
};

/**
 * The values `text` lists, as an edit of `previous`. A value the text still
 * names is the same value, wherever it moved. A new name in the place of
 * the one value that is gone is that value renamed, so the tokens that hold
 * it follow. Any other new name is a new value.
 */
export const enumValuesFromText = (
  previous: readonly EnumValue[],
  text: string,
): EnumValue[] => {
  const names = namesOfText(text);
  const kept = new Map(previous.map((value) => [value.name, value]));
  const gone = previous.filter((value) => !names.includes(value.name));
  const added = names.filter((name) => !kept.has(name));
  const renamed =
    gone.length === 1 &&
    added.length === 1 &&
    names.length === previous.length &&
    previous.indexOf(gone[0]!) === names.indexOf(added[0]!)
      ? gone[0]
      : undefined;
  return names.map(
    (name) =>
      kept.get(name) ??
      (renamed ? { ...renamed, name } : { id: generatePetrinautId(), name }),
  );
};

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
