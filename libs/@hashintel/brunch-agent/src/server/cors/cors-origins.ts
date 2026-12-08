/**
 * A server's allowed CORS origins, from the comma-separated list a variable
 * holds: exact HTTP(S) origins, checked lexically before WHATWG URL parsing
 * forgives a malformed one, and, where a list allows it, one leading wildcard
 * label in front of a domain.
 */

// Enforce exact lexical origins before WHATWG URL parsing normalizes forgiving separator forms.
const exactHttpOriginPattern =
  /^https?:\/\/(?:\[[0-9a-f:.]+\]|[^\s:/?#@\\]+)(?::[0-9]+)?\/?$/iu;

// One wildcard label in front of a domain with at least two labels: `*.stage.hash.ai`, never `*.ai`.
const wildcardHostPattern = /^\*\.[^.*]+(?:\.[^.*]+)+$/u;

export type CorsOriginListOptions = {
  /** The variable the list comes from, named in configuration errors. */
  readonly variable: string;
  /** Whether an entry may be a one-label wildcard. */
  readonly wildcards: boolean;
};

/**
 * `value` as an HTTP(S) origin; `undefined` when it is anything more or less
 * (a path, a query, credentials, a forgiving URL form), or a wildcard host
 * that `wildcards` does not allow.
 */
export const exactHttpOrigin = (
  value: string,
  { wildcards = false }: { readonly wildcards?: boolean } = {},
): string | undefined => {
  if (!exactHttpOriginPattern.test(value)) return undefined;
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
  )
    return undefined;
  if (
    url.hostname.includes("*") &&
    (!wildcards || !wildcardHostPattern.test(url.hostname))
  )
    return undefined;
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
 * naming `variable`. Wildcard entries match exactly one host label, like a
 * wildcard TLS certificate.
 */
export const parseCorsAllowedOrigins = (
  value: string | undefined,
  options: CorsOriginListOptions,
): string[] => {
  if (value === undefined || value.trim() === "") return [];
  const origins = value.split(",").map((entry) => {
    const origin = exactHttpOrigin(entry.trim(), options);
    if (origin === undefined) throw invalidConfiguration(options);
    return origin;
  });
  return [...new Set(origins)];
};
