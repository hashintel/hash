import { describe, expect, it } from "vitest";

import { apiOrigin } from "@local/hash-isomorphic-utils/environment";
import {
  blockProtocolPropertyTypes as props,
  systemEntityTypes,
  systemLinkEntityTypes,
} from "@local/hash-isomorphic-utils/ontology-type-ids";

import { visibleLinkFilter } from "../lookup";
import { fileLookup, fileSource } from "./file-source";

import type { EntityId } from "@blockprotocol/type-system";

describe("linked file previews", () => {
  const source = (url: string, mimeType: string) =>
    fileSource({
      [props.fileUrl.propertyTypeBaseUrl]: url,
      [props.mimeType.propertyTypeBaseUrl]: mimeType,
    });
  it("uses the file proxy for uploads and direct URLs for externally hosted documents", () => {
    expect(source(`${apiOrigin}/file/key`, "application/pdf")).toMatchObject({
      format: "pdf",
      directUrl: false,
    });
    expect(
      source("https://files.example.org/file/map", "image/png"),
    ).toMatchObject({ format: "image", directUrl: true });
    expect(
      source("https://files.example.org/a", "application/zip").format,
    ).toBe("other");
    expect(
      source(
        "https://files.example.org/a",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      ).format,
    ).toBe("docx");
  });
  it.each([
    "data:text/plain,abc",
    "file:///Users/map.png",
    "bad",
    "https://user:pass@example.com/a",
  ])("rejects unsafe preview source %s", (url) => {
    expect(source(url, "image/png").url).toBeUndefined();
  });
  it("restricts the link and its file endpoint independently", () => {
    const linkType = systemLinkEntityTypes.has.linkEntityTypeBaseUrl;
    const request = fileLookup({ id: "map", direction: "incoming", linkType });
    expect(request.typeBaseUrl).toBe(systemEntityTypes.file.entityTypeBaseUrl);
    const webId = "ab97f115-83eb-434d-909b-287e98083c1a";
    const filter = visibleLinkFilter(
      request.direction,
      `${webId}~${webId}` as EntityId,
      request.linkType,
    );
    expect(filter).toEqual({
      all: [
        { equal: [{ path: ["rightEntity", "webId"] }, { parameter: webId }] },
        { equal: [{ path: ["rightEntity", "uuid"] }, { parameter: webId }] },
        { equal: [{ path: ["archived"] }, { parameter: false }] },
        { equal: [{ path: ["type", "baseUrl"] }, { parameter: linkType }] },
      ],
    });
  });
});
