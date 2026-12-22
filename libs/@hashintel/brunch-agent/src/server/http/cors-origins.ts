/**
 * A server's allowed CORS origins, from the comma-separated list a variable
 * holds: exact HTTP(S) origins, checked lexically before WHATWG URL parsing
 * forgives a malformed one, and, where a list allows it, one leading wildcard
 * label in front of a domain. The variable's name and whether wildcards are
 * allowed are the host's; how a wildcard entry admits a request's origin is
 * the host's CORS policy, not this module's.
 */

/**
 * Whether every UTF-16 unit of `text` passes. Every unit a test rejects is
 * ASCII or other BMP whitespace, so units judge as code points would.
 */
const everyUnit = (text: string, test: (unit: string) => boolean) => {
  for (let i = 0; i < text.length; i++) {
    if (!test(text.charAt(i))) {
      return false;
    }
  }
  return true;
};

const isDigit = (char: string) => char >= "0" && char <= "9";

const isBracketedHostCharacter = (char: string) =>
  isDigit(char) ||
  (char >= "a" && char <= "f") ||
  (char >= "A" && char <= "F") ||
  char === ":" ||
  char === ".";

// No whitespace (what `trim` strips) and no separator URL parsing reads past a host.
const isHostCharacter = (char: string) =>
  char.trim() !== "" && !":/?#@\\".includes(char);

/** Nothing, or a colon and a port's digits. */
const isPortSuffix = (text: string) =>
  text === "" ||
  (text.length > 1 &&
    text.startsWith(":") &&
    everyUnit(text.slice(1), isDigit));

/**
 * Whether `value` is written as an exact origin: `http://` or `https://` in
 * any case, a bracketed IP literal or a host with no separator or whitespace,
 * an optional port, and at most a lone trailing slash. Checked before WHATWG
 * URL parsing, which would normalize forgiving separator forms.
 */
const isExactHttpOriginText = (value: string): boolean => {
  const scheme = ["https://", "http://"].find(
    (prefix) => value.slice(0, prefix.length).toLowerCase() === prefix,
  );
  if (scheme === undefined) {
    return false;
  }
  const authority = value.slice(
    scheme.length,
    value.endsWith("/") ? -1 : undefined,
  );

  const bracketEnd = authority.startsWith("[") ? authority.indexOf("]") : -1;
  if (
    bracketEnd > 1 &&
    everyUnit(authority.slice(1, bracketEnd), isBracketedHostCharacter) &&
    isPortSuffix(authority.slice(bracketEnd + 1))
  ) {
    return true;
  }

  const portStart = authority.indexOf(":");
  const host = portStart === -1 ? authority : authority.slice(0, portStart);
  return (
    host !== "" &&
    everyUnit(host, isHostCharacter) &&
    isPortSuffix(authority.slice(host.length))
  );
};

// One wildcard label in front of a domain with at least two labels: `*.stage.hash.ai`, never `*.ai`.
const wildcardHostPattern = /^\*\.[^.*]+(?:\.[^.*]+)+$/u;

export interface CorsOriginListOptions {
  /** The variable the list comes from, named in configuration errors. */
  readonly variable: string;
  /** Whether an entry may be a one-label wildcard. */
  readonly wildcards: boolean;
}

/**
 * `value` as an HTTP(S) origin; `undefined` when it is anything more or less
 * (a path, a query, credentials, a forgiving URL form), or a wildcard host
 * that `wildcards` does not allow.
 */
export const exactHttpOrigin = (
  value: string,
  { wildcards = false }: { readonly wildcards?: boolean } = {},
): string | undefined => {
  if (!isExactHttpOriginText(value)) {
    return undefined;
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }

  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.username !== "" ||
    url.password !== "" ||
    url.pathname !== "/" ||
    url.search !== "" ||
    url.hash !== "" ||
    url.origin === "null"
  ) {
    return undefined;
  }

  if (
    url.hostname.includes("*") &&
    (!wildcards || !wildcardHostPattern.test(url.hostname))
  ) {
    return undefined;
  }

  return url.origin;
};

const invalidConfiguration = ({
  variable,
  wildcards,
}: CorsOriginListOptions): Error =>
  new Error(
    wildcards
      ? `${variable} must contain only comma-separated exact HTTP(S) origins, optionally with one leading wildcard label such as https://*.example.com`
      : `${variable} must contain only comma-separated exact HTTP(S) origins`,
  );

/**
 * The origins `value` lists, normalized and deduplicated; none when it is
 * absent or blank. Any entry that is empty or not an exact origin throws,
 * naming `variable`.
 */
export const parseCorsAllowedOrigins = (
  value: string | undefined,
  options: CorsOriginListOptions,
): string[] => {
  if (value === undefined || value.trim() === "") {
    return [];
  }

  const entries = value.split(",").map((entry) => entry.trim());
  if (entries.some((entry) => entry.length === 0)) {
    throw invalidConfiguration(options);
  }

  return [
    ...new Set(
      entries.map((entry) => {
        const origin = exactHttpOrigin(entry, options);
        if (origin === undefined) {
          throw invalidConfiguration(options);
        }
        return origin;
      }),
    ),
  ];
};
