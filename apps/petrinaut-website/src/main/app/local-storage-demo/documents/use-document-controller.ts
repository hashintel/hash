import { useLibraryDocumentRepository } from "./use-library-document-repository";

import type { DocumentController } from "./document-repository";

export const useDocumentController = (input: {
  readonly documentId: string;
  readonly onOpenDocument: (documentId: string) => void;
}): {
  readonly controller: DocumentController;
} => {
  const repository = useLibraryDocumentRepository({
    documentId: input.documentId,
    onOpen: input.onOpenDocument,
  });
  const controller: DocumentController = {
    repository,
    createAndOpen: async ({ definition, title }) => {
      const created = await repository.actions.create({ definition, title });
      repository.open(created.documentId);
    },
  };
  return { controller };
};
