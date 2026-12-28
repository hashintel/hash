import type {
  PetrinautDocHandle,
  ReadableStore,
  SDCPN,
} from "@hashintel/petrinaut-core";

export interface DocumentRecord {
  readonly documentId: string;
  readonly title: string;
  /** ISO timestamp of the last change, when the source records one. */
  readonly lastUpdated?: string;
}

/** A stored document, open for editing. */
export interface OpenDocument {
  readonly handle: PetrinautDocHandle;
  /**
   * Why the editor does not show the stored document as it is now, or `null`.
   * While there is a reason, the editor shows the last version it could show.
   */
  readonly problem: ReadableStore<string | null>;
  /** The document's title as stored now. */
  readonly readTitle: () => string;
  readonly rename: (title: string) => void;
  readonly close: () => void;
}

type DocumentRepositoryStatus =
  | { readonly state: "loading" }
  | { readonly state: "ready" }
  /** The browser's storage could not be opened, so no document can be. */
  | { readonly state: "failed"; readonly message: string };

export interface DocumentRepository {
  readonly records: readonly DocumentRecord[];
  readonly current: DocumentRecord | null;
  readonly status: DocumentRepositoryStatus;
  readonly open: (documentId: string) => void;
  /** Opens a stored document for editing. The caller closes it. */
  readonly edit: (documentId: string) => Promise<OpenDocument>;
  readonly actions: {
    /** Stores a new document. Rejects when the browser does not keep it. */
    readonly create: (input: {
      readonly title: string;
      readonly definition: SDCPN;
    }) => Promise<DocumentRecord>;
  };
}

/** Host-level coordinator over the local document repository. */
export interface DocumentController {
  readonly repository: DocumentRepository;
  /** Rejects, and opens nothing, when the browser does not keep the document. */
  readonly createAndOpen: (input: {
    readonly title: string;
    readonly definition: SDCPN;
  }) => Promise<void>;
}
