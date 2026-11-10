import { StatusPage } from "../../../shared/status-page";

import type { UnreadableDocument } from "./documents/document-repository";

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
    body="This version of Petrinaut cannot read this document. A newer version may have saved it. The document is still saved in this browser, unchanged. Refresh Petrinaut and try again."
    detail={`Technical detail: ${unreadable.reason}`}
  />
);
