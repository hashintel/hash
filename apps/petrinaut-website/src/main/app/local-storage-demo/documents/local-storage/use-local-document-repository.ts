import { produce } from "immer";
import { useCallback, useMemo } from "react";

import {
  createLocalStorageNetRecord,
  holdsNetInStorage,
  type SDCPNInLocalStorage,
  useLocalStorageSDCPNs,
} from "../../use-local-storage-sdcpns";

import type {
  DocumentRecord,
  DocumentRepository,
} from "../document-repository";

type StoredDocuments = Record<string, SDCPNInLocalStorage>;

export interface LocalDocumentRepositoryAdapter {
  readonly repository: DocumentRepository;
  readonly storedDocuments: StoredDocuments;
  readonly updateStoredDocuments: (
    update: (documents: StoredDocuments) => StoredDocuments,
  ) => void;
}

const toDocumentRecord = (stored: SDCPNInLocalStorage): DocumentRecord => {
  return {
    documentId: stored.id,
    title: stored.title,
    definition: stored.sdcpn,
    lastUpdated: stored.lastUpdated,
  };
};

export const useLocalDocumentRepository = (input: {
  /** The open document. The host owns the choice, usually through the URL. */
  readonly documentId: string;
  /** Asks the host to open another document, by passing it back as `documentId`. */
  readonly onOpen: (documentId: string) => void;
}): LocalDocumentRepositoryAdapter => {
  const { documentId: currentDocumentId, onOpen } = input;
  const {
    ready: storageReady,
    storedSDCPNs,
    setStoredSDCPNs,
  } = useLocalStorageSDCPNs();

  const records = useMemo(
    () => Object.values(storedSDCPNs).map((stored) => toDocumentRecord(stored)),
    [storedSDCPNs],
  );
  const current =
    records.find(({ documentId }) => documentId === currentDocumentId) ?? null;

  const updateStoredDocuments = useCallback(
    (update: (previous: StoredDocuments) => StoredDocuments) => {
      setStoredSDCPNs(update);
    },
    [setStoredSDCPNs],
  );

  const open = useCallback(
    (documentId: string) => {
      if (documentId !== currentDocumentId) onOpen(documentId);
    },
    [currentDocumentId, onOpen],
  );

  const create = useCallback(
    ({
      definition,
      title,
    }: {
      readonly definition: DocumentRecord["definition"];
      readonly title: string;
    }): DocumentRecord => {
      const stored = createLocalStorageNetRecord({
        petriNetDefinition: definition,
        title,
      });
      // Added like any other change, so edits the browser refused earlier are
      // kept. That write swallows a refusal, and nothing may open a net the
      // browser does not hold: a refused net is taken back out.
      setStoredSDCPNs((previous) => ({ ...previous, [stored.id]: stored }));
      if (!holdsNetInStorage(localStorage, stored.id)) {
        setStoredSDCPNs((previous) =>
          Object.fromEntries(
            Object.entries(previous).filter(([id]) => id !== stored.id),
          ),
        );
        throw new Error(
          "Couldn't save the new net: browser storage is full or blocked",
        );
      }
      return toDocumentRecord(stored);
    },
    [setStoredSDCPNs],
  );

  const edit = useCallback(
    (documentId: string, title?: string) => {
      setStoredSDCPNs((previous) =>
        produce(previous, (draft) => {
          const document = draft[documentId];
          if (document === undefined) return;
          document.title = title ?? document.title;
          document.lastUpdated = new Date().toISOString();
        }),
      );
    },
    [setStoredSDCPNs],
  );
  const rename = useCallback<DocumentRepository["actions"]["rename"]>(
    ({ documentId, title }) => edit(documentId, title),
    [edit],
  );

  const repository = useMemo<DocumentRepository>(
    () => ({
      records,
      current,
      status: storageReady ? { state: "ready" } : { state: "loading" },
      open,
      actions: { create, rename, markEdited: edit },
    }),
    [create, current, edit, open, records, rename, storageReady],
  );

  return { repository, storedDocuments: storedSDCPNs, updateStoredDocuments };
};
