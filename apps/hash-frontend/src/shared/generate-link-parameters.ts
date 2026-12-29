import { Buffer } from "buffer/";

import { frontendUrl } from "@local/hash-isomorphic-utils/environment";
import { sanitizeHref } from "@local/hash-isomorphic-utils/sanitize";

import { isHrefExternal } from "./is-href-external";

import type { Url } from "next/dist/shared/lib/router/router";

/**
 * A RegExp to match the path of HASH or Block Protocol-formatted type URLs.
 * Captures:
 * 1. The base URL
 * 2. The kind (e.g. entity-type, data-type, property-type)
 * 3. The version (if present)
 */
const typeUrlRegExp =
  /(.*\/@.+\/types\/(entity-type|data-type|property-type)\/[^/]+\/)(?:v\/(\d+))?$/;

export const externalTypePath = (
  kind: string,
  baseUrl: string,
  version?: string,
) => {
  const encoded = Buffer.from(baseUrl).toString("base64");
  return `/types/external/${kind}/${encoded.replaceAll("/", "%2F")}${version ? `/v/${version}` : ""}`;
};

/**
 * For a given href to be used in a link:
 * 1. Ensures that the href is a valid http or https URL
 * 2. Rewrites external type URLs to use the internal type route
 * 3. Specifies whether the returned href points to a different site or not
 */
export const generateLinkParameters = (
  hrefToCheck?: string | Url,
): {
  isExternal: boolean;
  href: string;
} => {
  const href =
    typeof hrefToCheck === "string" ? hrefToCheck : hrefToCheck?.href;

  if (href === null || href === undefined) {
    return {
      isExternal: false,
      href: "",
    };
  }

  const sanitizedHref = sanitizeHref(href);
  if (!sanitizedHref) {
    return {
      isExternal: false,
      href: "",
    };
  }

  const isExternal = isHrefExternal(sanitizedHref);

  const paramsString = sanitizedHref.split("?")[1];

  // Check whether this matches a HASH-formatted type URL (BaseUrl or VersionedURL)
  const [, typeBaseUrl, typeKind, typeVersion] =
    sanitizedHref.split("?")[0]!.match(typeUrlRegExp) ?? [];

  if (typeBaseUrl && typeKind) {
    if (isExternal) {
      return {
        isExternal: false,
        href: `${externalTypePath(typeKind, typeBaseUrl, typeVersion)}${paramsString ? `?${paramsString}` : ""}`,
      };
    }

    const pathname = new URL(href, frontendUrl).pathname;
    return {
      isExternal: false,
      href: `${pathname}${paramsString ? `?${paramsString}` : ""}`,
    };
  }

  return {
    isExternal,
    href: sanitizedHref,
  };
};
