import { useEffect, useEffectEvent, useState } from "react";

import type { DocumentRecord, DocumentRepository } from "./document-repository";
import type {
  PetrinautDocHandle,
  PetrinautHandleCapabilities,
} from "@hashintel/petrinaut-core";

const DEMO_CAPABILITIES = {
  disabledExtensions: [],
} satisfies PetrinautHandleCapabilities;

/** Automerge and its WebAssembly load with the first net that is opened. */
const openNetHandle = async (document: DocumentRecord) => {
  const netDocuments = await import("./automerge/net-documents");
  return netDocuments.openNetHandle({
    id: document.documentId,
    definition: document.definition,
    capabilities: DEMO_CAPABILITIES,
  });
};

type ActiveHandle = {
  handle: PetrinautDocHandle;
  document: DocumentRecord;
};

/**
 * The live, editable handle of the open document, once its Automerge document
 * is open, and the reason when it could not be opened.
 */
export const useActiveHandle = (
  repository: DocumentRepository,
): {
  activeHandle: ActiveHandle | null;
  openError: string | null;
} => {
  const documentId = repository.current?.documentId;
  const [opened, setOpened] = useState<ActiveHandle | null>(null);
  const [failure, setFailure] = useState<{
    documentId: string;
    message: string;
  } | null>(null);
  const readDocument = useEffectEvent(() => repository.current);
  const markEdited = useEffectEvent(repository.actions.markEdited);

  // Opening reads the browser's database, and the open handle listens to the
  // Automerge document until it is closed.
  useEffect(() => {
    const document = readDocument();
    if (document === null) {
      return;
    }
    let closed = false;
    let close = () => {};
    openNetHandle(document)
      .then((net) => {
        if (closed) {
          net.close();
          return;
        }
        const stopMarking = net.handle.subscribe((event) => {
          if (event.source !== "remote") {
            markEdited(document.documentId);
          }
        });
        close = () => {
          stopMarking();
          net.close();
          setOpened((current) =>
            current?.handle === net.handle ? null : current,
          );
        };
        setOpened({ handle: net.handle, document });
        setFailure(null);
      })
      .catch((error: unknown) =>
        setFailure({
          documentId: document.documentId,
          message: error instanceof Error ? error.message : String(error),
        }),
      );
    return () => {
      closed = true;
      close();
    };
  }, [documentId]);

  return {
    activeHandle: opened?.document.documentId === documentId ? opened : null,
    openError:
      failure !== null && failure.documentId === documentId
        ? failure.message
        : null,
  };
};
