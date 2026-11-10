import { StatusPage } from "../../../shared/status-page";

import type {
  UnreadableDocument,
  UnreadableReason,
} from "./documents/document-repository";
import type { DocumentKeyPath } from "@hashintel/petrinaut-core";

/** Each key once, without its positions in lists, in the order first seen. */
const nameKeys = (keys: ReadonlyArray<DocumentKeyPath>): string =>
  [
    ...new Set(
      keys.map((path) =>
        path.filter((segment) => typeof segment === "string").join("."),
      ),
    ),
  ].join(", ");

/** What the page says about why the document cannot be opened. */
export const explainUnreadable = (
  reason: UnreadableReason,
): { body: string; detail: string } =>
  reason.kind === "unknown-keys"
    ? {
        body: "This document has fields that this version of Petrinaut does not read, and opening it here would lose them. A newer version may have saved it. The document is still saved in this browser, unchanged. Refresh Petrinaut and try again.",
        detail: `Fields not read: ${nameKeys(reason.keys)}`,
      }
    : {
        body: "This version of Petrinaut cannot read this document. A newer version may have saved it. The document is still saved in this browser, unchanged. Refresh Petrinaut and try again.",
        detail: `Technical detail: ${reason.message}`,
      };

/** Shown at the URL of a stored document this build cannot open. */
export const UnreadableDocumentPage = ({
  unreadable,
}: {
  unreadable: UnreadableDocument;
}) => (
  <StatusPage
    title={
      unreadable.title === ""
        ? "Can't open this document"
        : `Can't open "${unreadable.title}"`
    }
    {...explainUnreadable(unreadable.reason)}
  />
);
