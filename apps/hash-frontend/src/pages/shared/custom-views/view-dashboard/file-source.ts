import { apiOrigin } from "@local/hash-isomorphic-utils/environment";
import { systemEntityTypes } from "@local/hash-isomorphic-utils/ontology-type-ids";

import { getFileProperties } from "../../get-file-properties";

import type { LookupRequest } from "../lookup-page";
import type { FilePreview } from "../model";
import type { PropertyObject } from "@blockprotocol/type-system";

export const fileLookup = ({
  direction,
  linkType,
}: FilePreview): LookupRequest => ({
  direction,
  linkType,
  typeBaseUrl: systemEntityTypes.file.entityTypeBaseUrl,
  columns: [],
});

export const fileSource = (properties: PropertyObject) => {
  const {
    fileName,
    fileUrl,
    displayName,
    description,
    isImage,
    isPdf,
    isDocx,
  } = getFileProperties(properties);
  const url = fileUrl && URL.canParse(fileUrl) ? new URL(fileUrl) : undefined;
  const valid =
    url &&
    !url.username &&
    !url.password &&
    (url.protocol === "https:" || url.protocol === "http:");
  return {
    name: displayName ?? fileName,
    description,
    url: valid ? url.href : undefined,
    // Only HASH's file proxy accepts a credentialed request for a download URL.
    directUrl: !(
      url?.origin === new URL(apiOrigin).origin &&
      url.pathname.startsWith("/file/")
    ),
    format: isImage ? "image" : isPdf ? "pdf" : isDocx ? "docx" : "other",
  } as const;
};
