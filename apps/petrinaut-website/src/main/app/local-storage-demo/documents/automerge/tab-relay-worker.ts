import { MessageChannelNetworkAdapter } from "@automerge/automerge-repo-subduction-network-messagechannel";
/**
 * Passes changes between the tabs of this browser as they are made. It runs
 * as a shared worker: one for all tabs of the site. It keeps nothing on disk,
 * because each tab stores its own documents.
 *
 * The backend comes from the entry that loads its WebAssembly without a
 * top-level `await`: a shared worker that waits before it listens misses the
 * `connect` event of the tab that started it.
 */
import { SubductionBackend } from "@automerge/automerge-repo-subduction/base64";

const relay = new SubductionBackend({});

globalThis.addEventListener("connect", (event) => {
  for (const port of (event as MessageEvent).ports) {
    relay.addNetworkAdapter(new MessageChannelNetworkAdapter(port));
  }
});
