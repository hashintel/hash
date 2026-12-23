/**
 * A server's allowed CORS origins, from the comma-separated list a variable
 * holds: exact HTTP(S) origins, checked lexically before WHATWG URL parsing
 * forgives a malformed one, and, where a list allows it, one leading wildcard
 * label in front of a domain. The variable's name and whether wildcards are
 * allowed are the host's; how a wildcard entry admits a request's origin is
 * the host's CORS policy, not this module's.
 */

// The scheme as written, before WHATWG URL parsing forgives a missing or backward slash.
const httpSchemePrefix = /^https?:\/\//iu;

// Whitespace or a separator that URL parsing would read as more than an authority.
const authorityBreak = /[\s/?#@\\]/u;

const portDigits = /^[0-9]+$/u;

/**
 * Whether `value` is written as an exact origin: `http://` or `https://` in
 * any case, a host (a bracketed literal ends at its `]`), an optional port of
 * digits, and at most one trailing slash. Whether the host and port are valid
 * is left to URL parsing.
 */
const hasExactOriginShape = (value: string): boolean => {
  const scheme = httpSchemePrefix.exec(value)?.[0];
  if (scheme === undefined) {
    return false;
  }
  const authority = value.slice(
    scheme.length,
    value.endsWith("/") ? -1 : undefined,
  );
  const hostEnd = authority.startsWith("[")
    ? authority.indexOf("]") + 1
    : authority.includes(":")
      ? authority.indexOf(":")
      : authority.length;
  const port = authority.slice(hostEnd);
  return (
    hostEnd > 0 &&
    !authorityBreak.test(authority) &&
    (port === "" || (port.startsWith(":") && portDigits.test(port.slice(1))))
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
  if (!hasExactOriginShape(value)) {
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
