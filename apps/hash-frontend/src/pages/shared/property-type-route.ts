import { Buffer } from "buffer/";

import {
  componentsFromVersionedUrl,
  validateBaseUrl,
  validateVersionedUrl,
} from "@blockprotocol/type-system";

import { externalTypePath } from "../../shared/generate-link-parameters";
import { getTypeBaseUrl } from "../@/[shortname]/types/shared/get-type-base-url";

import type { BaseUrl, VersionedUrl } from "@blockprotocol/type-system";

export const parsePropertyTypePath = (
  asPath: string,
): { baseUrl: BaseUrl; propertyTypeId?: VersionedUrl } | null => {
  const path = asPath.replace(/[?#].*$/, "");
  const local =
    /^\/@([^/]+)\/types\/property-type\/([^/]+)(?:\/v\/([^/]+))?\/?$/.exec(
      path,
    );
  const external =
    /^\/types\/external\/property-type\/([^/]+)(?:\/v\/([^/]+))?\/?$/.exec(
      path,
    );

  let baseUrl: BaseUrl;
  if (local?.[1] && local[2]) {
    baseUrl = getTypeBaseUrl({
      namespaceWithAt: `@${local[1]}`,
      slug: local[2],
      kind: "property-type",
    });
  } else if (external?.[1]) {
    try {
      const encoded = decodeURIComponent(external[1]);
      if (!/^[a-zA-Z0-9+/]+={0,2}$/.test(encoded)) {
        return null;
      }
      const parsed = validateBaseUrl(
        Buffer.from(encoded, "base64").toString("utf8"),
      );
      if (parsed.type === "Err") {
        return null;
      }
      baseUrl = parsed.inner;
    } catch {
      return null;
    }
  } else {
    return null;
  }

  const version = local?.[3] ?? external?.[2];
  if (!version) {
    return { baseUrl };
  }

  const id = validateVersionedUrl(`${baseUrl}v/${version}`);
  return id.type === "Ok" ? { baseUrl, propertyTypeId: id.inner } : null;
};

export const propertyTypePath = (id: VersionedUrl) => {
  const path = new URL(id).pathname;
  // A different instance can have the same namespace and slug.
  if (parsePropertyTypePath(path)?.propertyTypeId === id) {
    return path;
  }
  const { baseUrl, version } = componentsFromVersionedUrl(id);
  return externalTypePath("property-type", baseUrl, version.toString());
};
