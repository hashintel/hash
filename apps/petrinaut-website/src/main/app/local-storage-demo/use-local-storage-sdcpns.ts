import { useCallback } from "react";

import {
  canonicalizePetrinautIds,
  generatePetrinautId,
  parseSDCPNFile,
  toPetrinautId,
} from "@hashintel/petrinaut-core";

import { readBrowserStorage, writeBrowserStorage } from "./browser-storage";
import { usePersistedState } from "./use-persisted-state";

import type {
  RecordRevisionId,
  UnreadableReason,
} from "./documents/document-repository";
import type { DocumentKeyPath, SDCPN } from "@hashintel/petrinaut-core";

const rootLocalStorageKey = "petrinaut-sdcpn";

export type SDCPNInLocalStorage = {
  /** The last write to this record; the next write must name it as predecessor. */
  revisionId?: RecordRevisionId;
  id: string;
  lastUpdated: string; // ISO timestamp
  sdcpn: SDCPN;
  title: string;
};

/**
 * A stored document this build cannot open. Its entry stays in storage as
 * written, so the build that saved it still opens it.
 */
export type UnreadableStoredNet = {
  /** The key the entry is stored under. */
  readonly id: string;
  readonly title: string;
  readonly reason: UnreadableReason;
};

type LocalStorageSDCPNsStore = Record<string, SDCPNInLocalStorage>;

/** The documents a store holds: the nets this build opens and the ones it cannot. */
type StoredNets = {
  readonly nets: LocalStorageSDCPNsStore;
  readonly unreadable: readonly UnreadableStoredNet[];
};
const noStoredNets: StoredNets = { nets: {}, unreadable: [] };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The collections every stored net has. What they hold is not checked. */
type StoredSDCPNIngress = Record<
  "places" | "transitions" | "types" | "parameters" | "differentialEquations",
  unknown[]
>;

const isStoredSDCPN = (value: unknown): value is StoredSDCPNIngress =>
  isRecord(value) &&
  Array.isArray(value.places) &&
  Array.isArray(value.transitions) &&
  Array.isArray(value.types) &&
  Array.isArray(value.parameters) &&
  Array.isArray(value.differentialEquations);

type StoredDocumentIngress = {
  readonly id: string;
  readonly lastUpdated: string;
  readonly revisionId?: unknown;
  readonly sdcpn: StoredSDCPNIngress;
  readonly title: string;
};

const isStoredDocumentIngress = (
  value: unknown,
  documentId: string,
): value is StoredDocumentIngress =>
  isRecord(value) &&
  value.id === documentId &&
  typeof value.id === "string" &&
  typeof value.title === "string" &&
  typeof value.lastUpdated === "string" &&
  isStoredSDCPN(value.sdcpn);

export const emptySDCPN: SDCPN = {
  places: [],
  transitions: [],
  types: [],
  parameters: [],
  differentialEquations: [],
};

/**
 * Creates the localStorage record for a newly created net, keeping the generated
 * id and last-updated timestamp in sync.
 */
export const createLocalStorageNetRecord = (params: {
  petriNetDefinition: SDCPN;
  title: string;
}): SDCPNInLocalStorage => {
  const now = new Date();

  return {
    id: generatePetrinautId(),
    title: params.title,
    sdcpn: params.petriNetDefinition,
    lastUpdated: now.toISOString(),
    revisionId: crypto.randomUUID(),
  };
};

/**
 * The stored envelope as written, before any entry is recognized as a document.
 * Content that is not a JSON object is treated as an empty envelope and is
 * replaced by the next write.
 */
const readRawStore = (storage: Storage): Record<string, unknown> => {
  const raw = readBrowserStorage(storage, rootLocalStorageKey);

  if (raw === null) {
    return {};
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }

  return isRecord(parsed) ? parsed : {};
};

/** What this build makes of one stored entry. */
type StoredEntryReading =
  | {
      readonly kind: "net";
      readonly net: SDCPNInLocalStorage;
      /** Whether the entry is stored in another form than `net` and is due a rewrite. */
      readonly stale: boolean;
    }
  | { readonly kind: "unreadable"; readonly net: UnreadableStoredNet }
  | { readonly kind: "unrecognized" };

/**
 * The keys of a stored net that this build does not read, found the way file
 * import finds them. A net that file import refuses reports none.
 */
const unknownKeysOf = ({
  sdcpn,
  title,
}: StoredDocumentIngress): ReadonlyArray<DocumentKeyPath> => {
  const parsed = parseSDCPNFile({ ...sdcpn, title });
  return parsed.ok ? parsed.unknownKeys : [];
};

/**
 * Reads one stored entry by itself. An entry that is not a document envelope
 * is unrecognized. A document is unreadable when its net has keys this build
 * does not read, or fails the conversion to Petrinaut ids: it is stored in a
 * shape this build does not read in full.
 */
const readStoredEntry = (
  documentId: string,
  value: unknown,
): StoredEntryReading => {
  if (!isStoredDocumentIngress(value, documentId)) {
    return { kind: "unrecognized" };
  }
  const unreadable = (reason: UnreadableReason): StoredEntryReading => ({
    kind: "unreadable",
    net: { id: documentId, title: value.title, reason },
  });
  let sdcpn: SDCPN;
  try {
    const unknownKeys = unknownKeysOf(value);
    if (unknownKeys.length > 0) {
      return unreadable({ kind: "unknown-keys", keys: unknownKeys });
    }
    sdcpn = canonicalizePetrinautIds(value.sdcpn as SDCPN);
  } catch (error) {
    return unreadable({
      kind: "failed",
      message: error instanceof Error ? error.message : String(error),
    });
  }
  const id = toPetrinautId(documentId);
  const revisionId =
    typeof value.revisionId === "string" ? value.revisionId : undefined;
  return {
    kind: "net",
    net: {
      id,
      title: value.title,
      lastUpdated: value.lastUpdated,
      sdcpn,
      revisionId: revisionId ?? crypto.randomUUID(),
    },
    stale:
      id !== documentId || sdcpn !== value.sdcpn || revisionId === undefined,
  };
};

/**
 * What this build makes of the entry `raw` holds under `documentId`, so that
 * an entry it cannot read costs only that entry. A net stored under a legacy
 * id moves to its net id when the store is rewritten. Where that key holds an
 * entry this build keeps as written, the move would replace it, so the legacy
 * net is unreadable and stays where it is.
 */
const readEntryOf = (
  raw: Record<string, unknown>,
  documentId: string,
): StoredEntryReading => {
  const reading = readStoredEntry(documentId, raw[documentId]);
  if (reading.kind !== "net") {
    return reading;
  }
  const { id, title } = reading.net;
  return id === documentId ||
    !Object.hasOwn(raw, id) ||
    readStoredEntry(id, raw[id]).kind === "net"
    ? reading
    : {
        kind: "unreadable",
        net: {
          id: documentId,
          title,
          reason: {
            kind: "failed",
            message:
              "Another stored document, which this version cannot read, holds its id.",
          },
        },
      };
};

/**
 * The stored entries a write of `documents` carries through unchanged: every
 * entry this build does not open as a net. Such an entry was written by
 * another version or damaged in transit, and no write deletes it.
 */
const keptEntries = (
  raw: Record<string, unknown>,
  documents: LocalStorageSDCPNsStore,
): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(raw).filter(
      ([documentId]) =>
        !Object.hasOwn(documents, documentId) &&
        readEntryOf(raw, documentId).kind !== "net",
    ),
  );

const serializeStore = (
  documents: LocalStorageSDCPNsStore,
  raw: Record<string, unknown>,
): string => JSON.stringify({ ...keptEntries(raw, documents), ...documents });

const writeStore = (
  storage: Storage,
  documents: LocalStorageSDCPNsStore,
  raw: Record<string, unknown> = readRawStore(storage),
): void =>
  writeBrowserStorage(
    storage,
    rootLocalStorageKey,
    serializeStore(documents, raw),
  );

/**
 * Whether a stored entry replaces the one already read under the same net id.
 * Two entries share a net id when one was written under a legacy id; the
 * later write wins, and on a tie the entry already keyed by its net id.
 */
const supersedes = (
  candidate: { readonly documentId: string; readonly lastUpdated: string },
  kept: SDCPNInLocalStorage | undefined,
): boolean =>
  kept === undefined ||
  candidate.lastUpdated > kept.lastUpdated ||
  (candidate.lastUpdated === kept.lastUpdated &&
    candidate.documentId === kept.id);

/**
 * Reads every recognized document: the nets this build opens, keyed by net id,
 * and the ones it cannot open. An entry stored under a legacy id, with legacy
 * entity ids, or without a revision id is rewritten once, so the key, the
 * record id and the entity ids move together.
 */
const readStore = (storage: Storage): StoredNets => {
  const raw = readRawStore(storage);
  const nets: LocalStorageSDCPNsStore = {};
  const unreadable: UnreadableStoredNet[] = [];
  let needsNormalization = false;
  for (const documentId of Object.keys(raw)) {
    const reading = readEntryOf(raw, documentId);
    if (reading.kind === "unreadable") {
      unreadable.push(reading.net);
    }
    if (reading.kind !== "net") {
      continue;
    }
    const { net } = reading;
    needsNormalization ||= reading.stale;
    if (
      supersedes({ documentId, lastUpdated: net.lastUpdated }, nets[net.id])
    ) {
      nets[net.id] = net;
    }
  }
  if (needsNormalization) {
    writeStore(storage, nets, raw);
  }
  return { nets, unreadable };
};

const readStoredNets = (): StoredNets => readStore(localStorage);

const writeStoredNets = ({ nets }: StoredNets): void =>
  writeStore(localStorage, nets);

/**
 * Adds a new net to `storage` and returns it. Unlike the editor's own writes,
 * this one throws when the browser refuses it, so a caller never links to a
 * net that was not kept.
 */
export const saveNetInStorage = (
  storage: Storage,
  params: { petriNetDefinition: SDCPN; title: string },
): SDCPNInLocalStorage => {
  const net = createLocalStorageNetRecord(params);
  const raw = readRawStore(storage);
  storage.setItem(
    rootLocalStorageKey,
    serializeStore({ ...readStore(storage).nets, [net.id]: net }, raw),
  );
  return net;
};

/** Whether `storage` holds the net `id`. */
export const holdsNetInStorage = (storage: Storage, id: string): boolean =>
  id in readRawStore(storage);

/** Adds an empty net to `storage` and returns it. */
export const startEmptyNetInStorage = (storage: Storage): SDCPNInLocalStorage =>
  saveNetInStorage(storage, {
    petriNetDefinition: emptySDCPN,
    title: "New Process",
  });

/**
 * The most recently edited net in `storage` that this build opens, or a new
 * empty one when it holds none.
 */
export const latestOrNewNetInStorage = (
  storage: Storage,
): SDCPNInLocalStorage =>
  Object.values(readStore(storage).nets).toSorted(
    (left, right) =>
      new Date(right.lastUpdated).getTime() -
      new Date(left.lastUpdated).getTime(),
  )[0] ?? startEmptyNetInStorage(storage);

export const useLocalStorageSDCPNs = () => {
  const [stored, setStored, ready] = usePersistedState({
    fallback: noStoredNets,
    read: readStoredNets,
    storageKey: rootLocalStorageKey,
    write: writeStoredNets,
  });

  // The repository's callbacks depend on this identity.
  const setStoredSDCPNs = useCallback(
    (
      update: (previous: LocalStorageSDCPNsStore) => LocalStorageSDCPNsStore,
    ): void =>
      setStored((previous) => {
        const nets = update(previous.nets);
        return nets === previous.nets ? previous : { ...previous, nets };
      }),
    [setStored],
  );

  return {
    ready,
    storedSDCPNs: stored.nets,
    unreadableSDCPNs: stored.unreadable,
    setStoredSDCPNs,
  };
};
