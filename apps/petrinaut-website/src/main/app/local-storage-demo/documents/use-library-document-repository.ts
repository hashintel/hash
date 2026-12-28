import {
  createReadableStore,
  type PetrinautHandleCapabilities,
} from "@hashintel/petrinaut-core";
import { useStore } from "@hashintel/petrinaut/react";

import { useTabNetLibrary } from "./use-tab-net-library";

import type { DocumentRecord, DocumentRepository } from "./document-repository";
import type { NetLibrary, NetRecord } from "./net-library";

const demoCapabilities = {
  disabledExtensions: [],
} satisfies PetrinautHandleCapabilities;

/** The list shown until the library is open. */
const noNets = createReadableStore<readonly NetRecord[]>([]);

const toDocumentRecord = (net: NetRecord): DocumentRecord => ({
  documentId: net.id,
  title: net.title,
  lastUpdated: net.lastUpdated,
});

/** The document repository of the demo: this tab's library of nets. */
export const useLibraryDocumentRepository = (input: {
  /** The open document. The host owns the choice, usually through the URL. */
  readonly documentId: string;
  /** Asks the host to open another document, by passing it back as `documentId`. */
  readonly onOpen: (documentId: string) => void;
}): DocumentRepository => {
  const { documentId: currentDocumentId, onOpen } = input;
  const opened = useTabNetLibrary();
  const library = opened.state === "ready" ? opened.library : null;
  const listed = library?.nets ?? noNets;
  const nets = useStore(listed);

  const records = nets.map(toDocumentRecord);
  const current =
    records.find(({ documentId }) => documentId === currentDocumentId) ?? null;

  const requireLibrary = (): NetLibrary => {
    if (library === null) {
      throw new Error("The nets of this browser are not open yet");
    }
    return library;
  };

  return {
    records,
    current,
    status:
      opened.state === "ready"
        ? { state: "ready" }
        : opened.state === "failed"
          ? { state: "failed", message: opened.message }
          : { state: "loading" },
    open: (documentId) => {
      if (documentId !== currentDocumentId) {
        onOpen(documentId);
      }
    },
    edit: async (documentId) =>
      requireLibrary().open({
        id: documentId,
        capabilities: demoCapabilities,
      }),
    actions: {
      create: async ({ definition, title }) =>
        toDocumentRecord(await requireLibrary().create({ definition, title })),
    },
  };
};
