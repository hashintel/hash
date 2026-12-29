import { useEffect, useEffectEvent, useState } from "react";

import type { DocumentRepository, OpenDocument } from "./document-repository";
import type { PetrinautDocHandle } from "@hashintel/petrinaut-core";

type ActiveHandle = {
  handle: PetrinautDocHandle;
  documentId: string;
  /** Why the editor does not show the stored document as it is now, or `null`. */
  problem: string | null;
  readTitle: OpenDocument["readTitle"];
  rename: OpenDocument["rename"];
};

/**
 * The live, editable handle of the open document, once its stored document is
 * open, and the reason when it could not be opened.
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
  const edit = useEffectEvent(repository.edit);

  // Opening reads the browser's database, and the open handle listens to the
  // stored document until it is closed.
  useEffect(() => {
    if (documentId === undefined) {
      return;
    }
    let closed = false;
    let close = () => {};
    edit(documentId)
      .then((document) => {
        if (closed) {
          document.close();
          return;
        }
        const stopReporting = document.problem.subscribe((problem) =>
          setOpened((current) =>
            current?.handle === document.handle
              ? { ...current, problem }
              : current,
          ),
        );
        close = () => {
          stopReporting();
          document.close();
          setOpened((current) =>
            current?.handle === document.handle ? null : current,
          );
        };
        setOpened({
          handle: document.handle,
          documentId,
          problem: document.problem.get(),
          readTitle: document.readTitle,
          rename: document.rename,
        });
        setFailure(null);
      })
      .catch((error: unknown) =>
        setFailure({
          documentId,
          message: error instanceof Error ? error.message : String(error),
        }),
      );
    return () => {
      closed = true;
      close();
    };
  }, [documentId]);

  return {
    activeHandle: opened?.documentId === documentId ? opened : null,
    openError:
      failure !== null && failure.documentId === documentId
        ? failure.message
        : null,
  };
};
