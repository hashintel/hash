/**
 * The one style of plugin ids and of the names a plugin gives its commands
 * and views, for the compiler and for `definePetrinautPlugin` at run time.
 *
 * A name is a word of lowercase letters, digits and hyphens, such as
 * `run-summary`. An id is two names or more joined by dots, as in
 * reverse-DNS names: `website.petrinaut-ai`. The editor joins an id and a
 * name with a dot, so one style leaves one spelling for each full id.
 */

type Letter =
  | "a"
  | "b"
  | "c"
  | "d"
  | "e"
  | "f"
  | "g"
  | "h"
  | "i"
  | "j"
  | "k"
  | "l"
  | "m"
  | "n"
  | "o"
  | "p"
  | "q"
  | "r"
  | "s"
  | "t"
  | "u"
  | "v"
  | "w"
  | "x"
  | "y"
  | "z";

type NameCharacter =
  | Letter
  | "0"
  | "1"
  | "2"
  | "3"
  | "4"
  | "5"
  | "6"
  | "7"
  | "8"
  | "9"
  | "-";

type HasOnlyNameCharacters<Text extends string> =
  Text extends `${infer First}${infer Rest}`
    ? First extends NameCharacter
      ? HasOnlyNameCharacters<Rest>
      : false
    : true;

/** `true` for a name in the style, and for `string`, which only the check at run time can read. */
export type IsPluginName<Text extends string> = string extends Text
  ? true
  : Text extends `${Letter}${string}`
    ? Text extends `${string}-`
      ? false
      : HasOnlyNameCharacters<Text>
    : false;

type AreNames<Text extends string> = Text extends `${infer Name}.${infer Rest}`
  ? IsPluginName<Name> extends true
    ? AreNames<Rest>
    : false
  : IsPluginName<Text>;

/** `true` for an id in the style, and for `string`, as {@link IsPluginName}. */
export type IsPluginId<Text extends string> = string extends Text
  ? true
  : Text extends `${string}.${string}`
    ? AreNames<Text>
    : false;

export const isPluginName = (text: string): boolean =>
  /^[a-z](?:[a-z0-9-]*[a-z0-9])?$/.test(text);

export const isPluginId = (text: string): boolean => {
  const names = text.split(".");
  return names.length > 1 && names.every(isPluginName);
};
