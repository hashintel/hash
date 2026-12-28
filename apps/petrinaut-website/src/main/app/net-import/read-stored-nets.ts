import {
  canonicalizePetrinautIds,
  migrateLegacyComponentKeys,
  toPetrinautId,
} from "@hashintel/petrinaut-core";

import { readBrowserStorage } from "../local-storage-demo/browser-storage";

import type { StoredNet, UnreadableNet } from "./stored-net";
import type { SDCPN } from "@hashintel/petrinaut-core";

/**
 * The local storage key under which Petrinaut saved every net before it kept
 * nets in Automerge: one JSON object, with an entry per net.
 */
export const storedNetsKey = "petrinaut-sdcpn";

/**
 * Whether `storage` holds anything under the key of the saved nets. Nothing
 * is parsed, so a page can ask before it does any other work for the import.
 */
export const holdsStoredNets = (storage: Storage): boolean =>
  readBrowserStorage(storage, storedNetsKey) !== null;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isStoredDefinition = (value: unknown): value is SDCPN =>
  isRecord(value) &&
  Array.isArray(value.places) &&
  Array.isArray(value.transitions) &&
  Array.isArray(value.types) &&
  Array.isArray(value.parameters) &&
  Array.isArray(value.differentialEquations);

/** The entries as they are saved. Content that is not a JSON object has none. */
const savedEntries = (storage: Storage): Record<string, unknown> => {
  const raw = readBrowserStorage(storage, storedNetsKey);
  if (raw === null) {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
};

/** A saved entry that is shaped like a net, before its content is converted. */
type SavedNet = {
  /** The key the entry is saved under: the net's id, in the form it had then. */
  key: string;
  /** The net's id in the form this build uses. */
  id: string;
  title: string;
  lastUpdated: string;
  sdcpn: SDCPN;
};

/** The net a saved entry holds, or null when the entry is not shaped like one. */
const savedNetOf = (key: string, entry: unknown): SavedNet | null =>
  isRecord(entry) &&
  entry.id === key &&
  typeof entry.title === "string" &&
  typeof entry.lastUpdated === "string" &&
  isStoredDefinition(entry.sdcpn)
    ? {
        key,
        id: toPetrinautId(key),
        title: entry.title,
        lastUpdated: entry.lastUpdated,
        sdcpn: entry.sdcpn,
      }
    : null;

/** Whether `candidate` is returned in place of `kept`, which holds the same net. */
const supersedes = (candidate: SavedNet, kept: SavedNet): boolean =>
  candidate.lastUpdated > kept.lastUpdated ||
  (candidate.lastUpdated === kept.lastUpdated &&
    candidate.key === candidate.id);

/**
 * Every net saved in `storage` before nets were kept in Automerge, and the
 * saved entries this build cannot read. Nothing is written: an entry in an
 * earlier form is converted in what is returned and stays as it is saved.
 *
 * Two entries hold one net when one of them was saved under an earlier form
 * of its id. The one edited last is returned, and of two edited at the same
 * time, the one saved under the net's id.
 *
 * `skip` holds the ids of nets to leave out. Their content is not converted,
 * which is most of the cost of reading a net.
 */
export const readStoredNets = (
  storage: Storage,
  { skip }: { skip?: ReadonlySet<string> } = {},
): { nets: StoredNet[]; unreadable: UnreadableNet[] } => {
  const saved = new Map<string, SavedNet>();
  const unreadable: UnreadableNet[] = [];
  for (const [key, entry] of Object.entries(savedEntries(storage))) {
    const net = savedNetOf(key, entry);
    if (net === null) {
      unreadable.push({
        key,
        title:
          isRecord(entry) && typeof entry.title === "string"
            ? entry.title
            : null,
      });
      continue;
    }
    const kept = saved.get(net.id);
    if (kept === undefined || supersedes(net, kept)) {
      saved.set(net.id, net);
    }
  }

  const nets: StoredNet[] = [];
  for (const { key, id, title, lastUpdated, sdcpn } of saved.values()) {
    if (skip?.has(id) === true) {
      continue;
    }
    try {
      nets.push({
        id,
        title,
        lastUpdated,
        definition: canonicalizePetrinautIds(migrateLegacyComponentKeys(sdcpn)),
      });
    } catch {
      // The entry is shaped like a net, and its content cannot be converted.
      unreadable.push({ key, title });
    }
  }
  return { nets, unreadable };
};
