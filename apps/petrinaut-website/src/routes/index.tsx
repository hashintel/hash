import { createFileRoute, redirect } from "@tanstack/react-router";

import { validateSharedExampleSearch } from "../examples/example-search";
import {
  latestOrNewNet,
  tabNetLibrary,
} from "../main/app/local-storage-demo/documents/net-library";
import { OpeningDocumentsPage } from "./-opening-documents-page";
import { StorageErrorPage } from "./-storage-error-page";

// `/` renders nothing of its own: it opens the most recently edited net at its
// own URL, starting one when the browser holds none. The list of nets is read
// from the browser's storage first, so the route waits for it. The redirect
// replaces, so Back skips the route.
export const Route = createFileRoute("/")({
  beforeLoad: async ({ search }) => {
    const net = await latestOrNewNet(await tabNetLibrary());
    throw redirect({
      to: "/local/$netId",
      params: { netId: net.id },
      search,
      replace: true,
    });
  },
  errorComponent: StorageErrorPage,
  pendingComponent: OpeningDocumentsPage,
  validateSearch: validateSharedExampleSearch,
});
