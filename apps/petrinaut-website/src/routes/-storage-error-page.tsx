import { StatusPage } from "../shared/status-page";

import type { ErrorComponentProps } from "@tanstack/react-router";

/**
 * The browser raises a `DOMException` when it refuses a storage call: the
 * quota is spent, or the site may not store data.
 */
const isStorageRefusal = (error: unknown): boolean =>
  error instanceof DOMException;

/**
 * Shown when a route could not open a net: the browser refused to save it, or
 * Petrinaut failed on the way there.
 */
export const StorageErrorPage = ({ error }: ErrorComponentProps) =>
  isStorageRefusal(error) ? (
    <StatusPage
      title="Couldn't save a document"
      body="Petrinaut saves documents in this browser, and the browser refused. Free up browser storage or allow this site to store data, then reload."
    />
  ) : (
    <StatusPage
      title="Couldn't open your documents"
      body="Petrinaut hit an error before it could open a document. Your saved documents are still in this browser. Reload to try again."
      detail={error.message}
    />
  );
