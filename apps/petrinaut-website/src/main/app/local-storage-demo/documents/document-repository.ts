import type { DocumentKeyPath, SDCPN } from "@hashintel/petrinaut-core";

/** Identifies one write of a stored record; each write names its predecessor. */
export type RecordRevisionId = string;

export interface DocumentRecord {
  readonly documentId: string;
  readonly revisionId: RecordRevisionId;
  readonly title: string;
  readonly definition: SDCPN;
  /** ISO timestamp of the last write, when the source records one. */
  readonly lastUpdated?: string;
}

/** Why this build cannot open a stored document. */
export type UnreadableReason =
  | {
      /** The net has keys this build does not read, and opening it would drop them. */
      readonly kind: "unknown-keys";
      readonly keys: ReadonlyArray<DocumentKeyPath>;
    }
  | {
      /** Reading the net failed. */
      readonly kind: "failed";
      readonly message: string;
    };

/** A stored document this build cannot open. It stays stored as written. */
export interface UnreadableDocument {
  readonly documentId: string;
  readonly title: string;
  readonly reason: UnreadableReason;
}

type DocumentRepositoryStatus =
  | { readonly state: "loading" }
  | { readonly state: "ready" };

export interface DocumentRepository {
  readonly records: readonly DocumentRecord[];
  /** The stored documents that are missing from `records` because this build cannot open them. */
  readonly unreadable: readonly UnreadableDocument[];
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
  };
  persistRevision(change: {
    readonly documentId: string;
    readonly definition: SDCPN;
    readonly previousRevisionId: RecordRevisionId;
    readonly revisionId: RecordRevisionId;
  }): Promise<void>;
}

/** Host-level coordinator over the local document repository. */
export interface DocumentController {
  readonly repository: DocumentRepository;
  createAndOpen(input: {
    readonly title: string;
    readonly definition: SDCPN;
  }): void;
}
