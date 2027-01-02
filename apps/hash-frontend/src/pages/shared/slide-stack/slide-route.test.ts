import { describe, expect, it } from "vitest";

import { frontendUrl } from "@local/hash-isomorphic-utils/environment";

import { isSlideList, readSlide, slidePath } from "./slide-route";

import type { SlideItem } from "./types";
import type {
  BaseUrl,
  EntityId,
  VersionedUrl,
} from "@blockprotocol/type-system";

describe("Types list slide links", () => {
  const local = "/@alice/types/entity-type/airport/v/1";
  const airport: SlideItem = {
    kind: "entityType",
    itemId: (frontendUrl + local) as VersionedUrl,
  };
  it("keeps the listing underneath a shareable local type", () => {
    const page = "/types/entity-type?sort=name#grid";
    const path = slidePath(page, airport, "definition");
    expect(path).toBe(
      `/types/entity-type?sort=name&slide=${local}&slideTab=definition#grid`,
    );
    expect(readSlide(path)).toEqual(airport);
    expect(slidePath(path)).toBe(page);
  });
  it("keeps local and external property slides open on a filtered Types list", () => {
    const page = "/types/property-type?view=table&hide=lastEdited";
    const path = "/@alice/types/property-type/airport-code/v/1";
    for (const origin of [frontendUrl, "https://example.com"]) {
      const item: SlideItem = {
        kind: "propertyType",
        itemId: `${origin}${path}` as VersionedUrl,
      };
      const link = slidePath(page, item);
      expect(readSlide(link)).toEqual(item);
      expect(slidePath(link)).toBe(page);
    }
  });
  it("restores the originating type when a nested entity has multiple types", () => {
    const item: SlideItem = {
      kind: "entity",
      itemId:
        "ab97f115-83eb-434d-909b-287e98083c1a~ace99e1a-5311-5451-a082-6b31db76792d" as EntityId,
      fromType: `${frontendUrl}/@alice/types/entity-type/airport/` as BaseUrl,
    };
    const nested = slidePath(slidePath("/types", airport, "entities"), item);
    expect(readSlide(nested)).toEqual(item);
    expect(slidePath(nested, airport)).toBe(slidePath("/types", airport));
  });
  it("round trips external type IDs without navigating to them", () => {
    const item: SlideItem = {
      kind: "dataType",
      itemId: "https://example.com/types/data-type/length/v/2",
    };
    expect(readSlide(slidePath("/types", item))).toEqual(item);
  });
  it("ignores malformed links and leaves other pages out", () => {
    expect(isSlideList("/types?slide=abc")).toBe(true);
    expect(isSlideList("/types/external/entity-type/abc")).toBe(false);
    expect(isSlideList("/entities")).toBe(false);
    for (const query of [
      "//other.example",
      "bad",
      "/@alice/types/entity-type/airport/v/no",
      "entityType:javascript:example",
    ]) {
      expect(readSlide(`/types?slide=${query}`)).toBeUndefined();
    }
  });
});
