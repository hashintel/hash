import {
  createFileRoute,
  useNavigate,
  useParams,
  useSearch,
} from "@tanstack/react-router";

import { validateSharedExampleSearch } from "../examples/example-search";
import { LocalStorageDemoApp } from "../main/app/local-storage-demo/local-storage-demo-app";
import { StoredNetsOffer } from "../main/app/net-import/stored-nets-offer";
import { BrowserOptimizationProvider } from "../main/app/optimization-demo/browser-optimization-provider";

function LocalDocumentRoute() {
  const navigate = useNavigate({ from: "/local/$netId" });
  const { netId } = useParams({ from: "/local/$netId" });
  const search = useSearch({ from: "/local/$netId" });

  const openNet = (nextNetId: string) => {
    void navigate({ params: { netId: nextNetId }, search: {} });
  };

  return (
    <>
      <BrowserOptimizationProvider>
        <LocalStorageDemoApp
          netId={netId}
          onOpenNet={openNet}
          onSearchChange={(nextSearch, history) => {
            void navigate({
              replace: history === "replace",
              search: nextSearch,
            });
          }}
          search={search}
        />
      </BrowserOptimizationProvider>
      <StoredNetsOffer netId={netId} onOpenNet={openNet} />
    </>
  );
}

export const Route = createFileRoute("/local/$netId")({
  component: LocalDocumentRoute,
  validateSearch: validateSharedExampleSearch,
});
