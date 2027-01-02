import {
  isEntityId,
  validateBaseUrl,
  validateVersionedUrl,
} from "@blockprotocol/type-system";
import { frontendUrl } from "@local/hash-isomorphic-utils/environment";

import type { SlideItem } from "./types";

// Only the Types list opts in. A shared link restores the visible slide, while
// callbacks, unpublished proposals and the rest of the stack stay in memory.
export const isSlideList = (path: string) =>
  /^\/types(?:\/(?:entity-type|link-type|property-type|data-type))?\/?$/.test(
    new URL(path, frontendUrl).pathname,
  );

export const slidePath = (
  path: string,
  item?: SlideItem,
  tab?: string,
  slideIndex?: number,
) => {
  const url = new URL(path, frontendUrl);
  url.searchParams.delete("slide");
  url.searchParams.delete("slideFrom");
  url.searchParams.delete("slideTab");
  url.searchParams.delete("slideIndex");
  if (item && !(item.kind === "entity" && item.proposedEntitySubgraph)) {
    if (item.kind === "entity") {
      url.searchParams.set("slide", item.itemId);
      if (item.fromType) {
        url.searchParams.set("slideFrom", item.fromType);
      }
    } else {
      const id = item.itemId;
      const local =
        id.startsWith(`${frontendUrl}/@`) &&
        id.includes(
          item.kind === "entityType"
            ? "/types/entity-type/"
            : item.kind === "propertyType"
              ? "/types/property-type/"
              : "/types/data-type/",
        );
      url.searchParams.set(
        "slide",
        local ? id.slice(frontendUrl.length) : `${item.kind}:${id}`,
      );
    }
    if (slideIndex !== undefined) {
      url.searchParams.set("slideIndex", String(slideIndex));
    }
    if (tab) {
      url.searchParams.set("slideTab", tab);
    }
  }
  // Keep local type paths readable in the address bar.
  const search = url.search.replace(
    /([?&]slide=)(%2F%40[^&]*)/i,
    (_, prefix: string, value: string) =>
      prefix + value.replace(/%2F/gi, "/").replace(/%40/gi, "@"),
  );
  return url.pathname + search + url.hash;
};

export const readSlide = (path: string): SlideItem | undefined => {
  const { searchParams } = new URL(path, frontendUrl);
  const raw = searchParams.get("slide");
  if (!raw || raw.length > 2100) {
    return;
  }
  if (isEntityId(raw)) {
    const from = validateBaseUrl(searchParams.get("slideFrom") ?? "");
    return {
      kind: "entity",
      itemId: raw,
      fromType: from.type === "Ok" ? from.inner : undefined,
    };
  }
  const local =
    /^\/@[^/]+\/types\/(entity-type|property-type|data-type)\/[^/]+\/v\/[^/]+$/.exec(
      raw,
    );
  const external = /^(entityType|propertyType|dataType):(https?:\/\/.+)$/.exec(
    raw,
  );
  const id = local ? frontendUrl + raw : external?.[2];
  if (!id) {
    return;
  }
  const parsed = validateVersionedUrl(id);
  if (parsed.type === "Ok") {
    return {
      kind:
        local?.[1] === "data-type" || external?.[1] === "dataType"
          ? "dataType"
          : local?.[1] === "property-type" || external?.[1] === "propertyType"
            ? "propertyType"
            : "entityType",
      itemId: parsed.inner,
    };
  }
};
