import {
  type DocHandle,
  parseAutomergeUrl,
  type Repo,
} from "@automerge/automerge-repo/slim";

import { createReadableStore } from "@hashintel/petrinaut-core";

import { messageOf } from "./change-message";
import { createAutomergeDocHandle } from "./create-automerge-doc-handle";
import { findDocument } from "./find-document";
import { documentUrlOf, netIdOf } from "./net-address";
import {
  firstVersionOf,
  type NetDocument,
  netDocumentLayoutVersion,
  netDocumentOf,
} from "./net-document";
import { type NetIndexDocument, openNetIndex } from "./net-index";

import type { NetLibrary, NetRecord } from "../net-library";

/**
 * The shortest time between two writes of a net's last edit to the list. Each
 * write is a change the list keeps, so one per edit would grow it without end.
 */
const lastEditWriteInterval = 10_000;

const recordsOf = (index: NetIndexDocument): NetRecord[] =>
  Object.entries(index.nets).map(([id, net]) => ({
    id,
    title: net.title,
    lastUpdated: new Date(net.lastUpdated).toISOString(),
  }));

/**
 * The nets of a browser profile, in `repo`: each net in an Automerge document
 * of its own, and their list in one more, whose address `storage` holds.
 */
export const openNetLibrary = async (
  repo: Repo,
  storage: Storage,
): Promise<NetLibrary> => {
  const index = await openNetIndex(repo, storage);
  const listed = (): NetIndexDocument => {
    const stored = index.doc();
    if (stored === undefined) {
      throw new Error("The list of nets is no longer open");
    }
    return stored;
  };
  /**
   * Nets this tab listed and the browser then refused to keep. The list's
   * document takes no edit after a save that failed, so they stay in it until
   * the page reloads, and are left out here.
   */
  const refused = new Set<string>();
  const kept = (stored: NetIndexDocument): NetRecord[] =>
    recordsOf(stored).filter(({ id }) => !refused.has(id));
  const nets = createReadableStore<readonly NetRecord[]>(kept(listed()));
  index.on("change", ({ doc }) => {
    if (doc !== undefined) {
      nets.set(kept(doc));
    }
  });

  /** Edits the list where nothing waits for the edit to be stored. */
  const editList = (edit: (draft: NetIndexDocument) => void) => {
    index.change(edit).catch((cause: unknown) => {
      // eslint-disable-next-line no-console -- nothing awaits this write, so its failure has no caller to reach
      console.error("The browser did not save the list of nets", cause);
    });
  };

  const create: NetLibrary["create"] = async ({ title, definition }) => {
    let document: DocHandle<NetDocument> | undefined;
    let id: string | undefined;
    try {
      // The net is stored before the list names it, and the list before
      // anything opens the net: each step resolves once the browser holds
      // what it wrote.
      document = await repo.create<NetDocument>(
        netDocumentOf({ title, definition }),
      );
      const netId = netIdOf(document.url);
      const lastUpdated = Date.now();
      id = netId;
      await index.change((draft) => {
        draft.nets[netId] = { title, lastUpdated };
      });
      return {
        id: netId,
        title,
        lastUpdated: new Date(lastUpdated).toISOString(),
      };
    } catch (cause) {
      // Nothing may open a net the browser does not hold: a refused net is
      // taken back out.
      if (id !== undefined) {
        refused.add(id);
        nets.set(kept(listed()));
      }
      if (document !== undefined) {
        await repo.delete(document.documentId).catch(() => {});
      }
      throw new Error(
        "Couldn't save the new net: browser storage is full or blocked",
        { cause },
      );
    }
  };

  const importNet: NetLibrary["importNet"] = async (net) => {
    if (listed().nets[net.id] !== undefined) {
      return;
    }
    const { documentId } = parseAutomergeUrl(documentUrlOf(net.id));
    const firstVersion = firstVersionOf(net);
    let listedHere = false;
    try {
      // Another tab may be importing the same net: both start its document
      // from the same first version, which the repo takes once. Each step
      // resolves once the browser holds what it wrote.
      await repo.import<NetDocument>(firstVersion, {
        docId: documentId,
      });
      const editedAt = new Date(net.lastUpdated).getTime();
      const lastUpdated = Number.isNaN(editedAt) ? Date.now() : editedAt;
      // Another tab may have listed the net while this one stored it.
      if (listed().nets[net.id] === undefined) {
        listedHere = true;
        await index.change((draft) => {
          draft.nets[net.id] = { title: net.title, lastUpdated };
        });
      }
    } catch (cause) {
      // The net stays where it was saved before, so the list does not name it.
      if (listedHere) {
        refused.add(net.id);
        nets.set(kept(listed()));
      }
      throw new Error(
        "Couldn't save the net: browser storage is full or blocked",
        { cause },
      );
    }
  };

  const open: NetLibrary["open"] = async ({ id, capabilities }) => {
    const document = await findDocument<NetDocument>(repo, documentUrlOf(id));
    if (document === undefined) {
      throw new Error(
        "This net is in the list of this browser, but the browser no longer holds its content.",
      );
    }
    const stored = document.doc();
    if (
      stored !== undefined &&
      stored.layoutVersion > netDocumentLayoutVersion
    ) {
      throw new Error(
        "This net was saved by a newer version of Petrinaut. Reload the page to get that version.",
      );
    }
    const net = createAutomergeDocHandle({ id, document, capabilities });

    // The list's copy of the title follows the net's document.
    const storedTitle = stored?.title;
    if (
      typeof storedTitle === "string" &&
      listed().nets[id] !== undefined &&
      listed().nets[id]?.title !== storedTitle
    ) {
      editList((draft) => {
        const listedNet = draft.nets[id];
        if (listedNet !== undefined) {
          listedNet.title = storedTitle;
        }
      });
    }

    const writeLastEdit = () => {
      editList((draft) => {
        const listedNet = draft.nets[id];
        if (listedNet !== undefined) {
          listedNet.lastUpdated = Date.now();
        }
      });
    };
    let waiting: ReturnType<typeof setTimeout> | undefined;
    let editedWhileWaiting = false;
    const recordEdit = () => {
      if (waiting !== undefined) {
        editedWhileWaiting = true;
        return;
      }
      writeLastEdit();
      waiting = setTimeout(() => {
        waiting = undefined;
        if (editedWhileWaiting) {
          editedWhileWaiting = false;
          recordEdit();
        }
      }, lastEditWriteInterval);
    };
    const stopRecording = net.handle.subscribe((event) => {
      if (event.source !== "remote") {
        recordEdit();
      }
    });

    return {
      handle: net.handle,
      problem: net.problem,
      readTitle: () => document.doc()?.title ?? "",
      rename: (title) => {
        document
          .change(
            (draft) => {
              draft.title = title;
            },
            { message: messageOf({ action: "setTitle" }) },
          )
          .catch((cause: unknown) => {
            // eslint-disable-next-line no-console -- nothing awaits this write, so its failure has no caller to reach
            console.error("The browser did not save the net's title", cause);
          });
        editList((draft) => {
          const listedNet = draft.nets[id];
          if (listedNet !== undefined) {
            listedNet.title = title;
            listedNet.lastUpdated = Date.now();
          }
        });
      },
      close: () => {
        stopRecording();
        clearTimeout(waiting);
        if (editedWhileWaiting) {
          writeLastEdit();
        }
        net.close();
      },
    };
  };

  return { nets, create, importNet, open };
};
