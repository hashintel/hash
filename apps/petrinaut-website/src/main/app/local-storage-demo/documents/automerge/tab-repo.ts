import { MessageChannelNetworkAdapter } from "@automerge/automerge-repo-subduction-network-messagechannel";
import { IndexedDBStorageAdapter } from "@automerge/automerge-repo-subduction-storage-indexeddb";
import { SubductionBackend } from "@automerge/automerge-repo-subduction/base64";
import { Repo } from "@automerge/automerge-repo/slim";

// The repo works on Automerge documents, so Automerge is loaded before it.
import "./automerge";

const database = "petrinaut-website-nets";

/**
 * Connects `backend` to the other tabs of this browser, through a shared
 * worker that passes changes on. A browser without shared workers, or one
 * whose worker does not start, edits without them: every tab still stores
 * its own changes, and reads the other tabs' when it opens a net.
 */
const joinOtherTabs = (backend: SubductionBackend) => {
  if (typeof SharedWorker === "undefined") {
    return;
  }
  const worker = new SharedWorker(
    new URL("./tab-relay-worker.ts", import.meta.url),
    { type: "module", name: "petrinaut-nets" },
  );
  const adapter = new MessageChannelNetworkAdapter(worker.port);
  worker.addEventListener("error", () => {
    void backend.removeNetworkAdapter(adapter);
  });
  backend.addNetworkAdapter(adapter);
};

const openTabRepo = async (): Promise<Repo> => {
  const storage = new IndexedDBStorageAdapter({ database });
  // A browser that blocks its database must not look like one with no nets:
  // a read that fails here refuses the repo.
  await storage.loadMany([database]);
  const backend = new SubductionBackend({ storage });
  joinOtherTabs(backend);
  return new Repo({ backend });
};

let opening: Promise<Repo> | undefined;

/**
 * This tab's Automerge repo: it keeps documents in IndexedDB, and exchanges
 * changes with the other tabs of this browser as they are made.
 */
export const tabRepo = (): Promise<Repo> => {
  opening ??= openTabRepo();
  return opening;
};
