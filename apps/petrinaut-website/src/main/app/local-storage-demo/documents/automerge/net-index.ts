import {
  type AutomergeUrl,
  type DocHandle,
  generateAutomergeUrl,
  isValidAutomergeUrl,
  parseAutomergeUrl,
  type Repo,
} from "@automerge/automerge-repo/slim";

import { Automerge } from "./automerge";
import { findDocument } from "./find-document";

/**
 * The version of the layout below. It counts changes to where things sit in
 * the list's document.
 */
export const netIndexLayoutVersion = 1;

/**
 * The list of a browser profile's nets, as its Automerge document holds it.
 *
 * A net's title is a copy of the one in the net's own document, kept here so
 * that the list can be shown without opening every net.
 */
export type NetIndexDocument = {
  /** The layout version of the build that started the document. */
  layoutVersion: number;
  nets: {
    [netId: string]: {
      title: string;
      /** When the net was last edited in this profile, in milliseconds since the epoch. */
      lastUpdated: number;
    };
  };
};

/** The local storage key that holds the address of this profile's list. */
export const netIndexKey = "petrinaut-website:net-index";

/**
 * The first version of a list. Every tab makes the same change, so two tabs
 * that start the list of one profile at once start one history, not two.
 */
const firstVersion = (): Uint8Array =>
  Automerge.save(
    Automerge.change(
      Automerge.init<NetIndexDocument>({ actor: "00".repeat(16) }),
      { time: 0 },
      (draft) => {
        draft.layoutVersion = netIndexLayoutVersion;
        draft.nets = {};
      },
    ),
  );

/**
 * The address of this profile's list: the one `storage` holds, or a new one
 * that it holds from now on. The address is random, so two profiles never
 * share a list, wherever their documents are later sent.
 */
const claimAddress = (
  storage: Storage,
): { url: AutomergeUrl; isNew: boolean } => {
  const held = storage.getItem(netIndexKey);
  if (held !== null && isValidAutomergeUrl(held)) {
    return { url: held, isNew: false };
  }
  storage.setItem(netIndexKey, generateAutomergeUrl());
  // Read back, because another tab may have written its own at this moment:
  // the address the browser kept is the profile's.
  const kept = storage.getItem(netIndexKey);
  if (kept === null || !isValidAutomergeUrl(kept)) {
    throw new Error(
      "The browser did not keep the address of the list of nets: its storage is full or blocked",
    );
  }
  return { url: kept, isNew: true };
};

/** A new, empty list at `url`, stored. */
const start = (
  repo: Repo,
  url: AutomergeUrl,
): Promise<DocHandle<NetIndexDocument>> =>
  repo.import<NetIndexDocument>(firstVersion(), {
    docId: parseAutomergeUrl(url).documentId,
  });

/** The list at `url`: the one `repo` stores or a peer has, or a new, empty one. */
const findOrStart = async (
  repo: Repo,
  url: AutomergeUrl,
): Promise<DocHandle<NetIndexDocument>> =>
  (await findDocument<NetIndexDocument>(repo, url)) ?? start(repo, url);

/**
 * The list of this browser profile's nets, started when the profile has none.
 * Throws when `storage` keeps no address, when the document at the address is
 * not a list, and when the list was laid out by a later build than this one.
 */
export const openNetIndex = async (
  repo: Repo,
  storage: Storage,
): Promise<DocHandle<NetIndexDocument>> => {
  const { url, isNew } = claimAddress(storage);
  // A list whose address was made just now is stored nowhere yet: looking for
  // it would only wait for peers that cannot have it.
  const index = await (isNew ? start(repo, url) : findOrStart(repo, url));
  if (storage.getItem(netIndexKey) !== url) {
    // The address changed while the list was opening: open the one kept now.
    return openNetIndex(repo, storage);
  }
  const stored = index.doc();
  if (stored?.nets === undefined) {
    throw new Error("The list of nets in this browser cannot be read");
  }
  if (stored.layoutVersion > netIndexLayoutVersion) {
    throw new Error(
      "The list of nets in this browser was saved by a newer version of Petrinaut. Reload the page to get that version.",
    );
  }
  return index;
};
