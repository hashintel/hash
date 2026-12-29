import {
  createFileRoute,
  useNavigate,
  useSearch,
} from "@tanstack/react-router";

import { validateSharedExampleSearch } from "../examples/example-search";
import { useTabNetLibrary } from "../main/app/local-storage-demo/documents/use-tab-net-library";
import { ImportPage } from "../main/app/net-import/import-page";
import { OpeningDocumentsPage } from "./-opening-documents-page";
import { StorageErrorPage } from "./-storage-error-page";

function ImportRoute() {
  const navigate = useNavigate({ from: "/import" });
  const search = useSearch({ from: "/import" });
  const opened = useTabNetLibrary();

  if (opened.state === "loading") {
    return <OpeningDocumentsPage />;
  }
  if (opened.state === "failed") {
    return <StorageErrorPage />;
  }

  return (
    <ImportPage
      library={opened.library}
      onDone={(netId) => {
        // Both replace, so Back skips the import once it is answered.
        void (netId === null
          ? navigate({ to: "/", search, replace: true })
          : navigate({
              to: "/local/$netId",
              params: { netId },
              search,
              replace: true,
            }));
      }}
    />
  );
}

// `/import` offers the nets an earlier version of Petrinaut saved in this
// browser's local storage. Once the visitor has answered, it opens the
// imported net edited last, or sends them to `/` when they imported none. It
// passes its search on, which is the search `/` came with.
export const Route = createFileRoute("/import")({
  component: ImportRoute,
  validateSearch: validateSharedExampleSearch,
});
