import type { SDCPN } from "@hashintel/petrinaut-core";

export interface DocumentRecord {
  readonly documentId: string;
  readonly title: string;
  /** The net as first stored. Its later changes are in its Automerge document. */
  readonly definition: SDCPN;
  /** ISO timestamp of the last change, when the source records one. */
  readonly lastUpdated?: string;
}

type DocumentRepositoryStatus =
  | { readonly state: "loading" }
  | { readonly state: "ready" };

export interface DocumentRepository {
  readonly records: readonly DocumentRecord[];
  readonly current: DocumentRecord | null;
  readonly status: DocumentRepositoryStatus;
  open(documentId: string): void;
  readonly actions: {
    readonly create: (input: {
      readonly title: string;
      readonly definition: SDCPN;
    }) => DocumentRecord;
    readonly rename: (input: {
      readonly documentId: string;
      readonly title: string;
    }) => void;
    /** Records that the document was changed just now. */
    readonly markEdited: (documentId: string) => void;
  };
}

/** Host-level coordinator over the local document repository. */
export interface DocumentController {
  readonly repository: DocumentRepository;
  createAndOpen(input: {
    readonly title: string;
    readonly definition: SDCPN;
  }): void;
}
