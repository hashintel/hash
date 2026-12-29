import { createFileRoute, redirect } from "@tanstack/react-router";

import {
  startEmptyNet,
  tabNetLibrary,
} from "../main/app/local-storage-demo/documents/net-library";
import { OpeningDocumentsPage } from "./-opening-documents-page";
import { StorageErrorPage } from "./-storage-error-page";

// `/new` renders nothing of its own: it starts a net and opens it at its own
// URL, once the browser has stored it. The redirect replaces, so a reload
// cannot make a second net and Back skips the route.
export const Route = createFileRoute("/new")({
  beforeLoad: async () => {
    const net = await startEmptyNet(await tabNetLibrary());
    throw redirect({
      to: "/local/$netId",
      params: { netId: net.id },
      replace: true,
    });
  },
  errorComponent: StorageErrorPage,
  pendingComponent: OpeningDocumentsPage,
});
