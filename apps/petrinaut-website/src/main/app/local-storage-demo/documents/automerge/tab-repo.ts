import { BroadcastChannelNetworkAdapter } from "@automerge/automerge-repo-network-broadcastchannel";
import { IndexedDBStorageAdapter } from "@automerge/automerge-repo-storage-indexeddb";
import { Repo } from "@automerge/automerge-repo/slim";

const name = "petrinaut-nets";

const openTabRepo = async (): Promise<Repo> => {
  const storage = new IndexedDBStorageAdapter(name);
  // A repo takes storage it cannot read for empty storage, and would start
  // every net again from its first version: refuse to open one instead.
  await storage.loadRange([name]);
  return new Repo({
    storage,
    network: [new BroadcastChannelNetworkAdapter({ channelName: name })],
  });
};

let opening: Promise<Repo> | undefined;

/**
 * This tab's Automerge repo: documents are kept in IndexedDB and exchanged
 * with the other tabs of this browser as they change.
 */
export const tabRepo = (): Promise<Repo> => {
  opening ??= openTabRepo();
  return opening;
};
