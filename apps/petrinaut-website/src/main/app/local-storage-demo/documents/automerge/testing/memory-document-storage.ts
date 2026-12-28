import {
  MemoryStorageAdapter,
  SubductionBackend,
} from "@automerge/automerge-repo-subduction/base64";
import { Repo } from "@automerge/automerge-repo/slim";

// A repo works on Automerge documents, so Automerge is loaded before it.
import "../automerge";

/**
 * Document storage that lasts as long as the test. `openRepo` opens a repo on
 * it as a tab does on the browser's database: two of them share what is
 * stored, and exchange nothing while they are open.
 */
export const memoryDocumentStorage = (): { openRepo: () => Repo } => {
  const storage = new MemoryStorageAdapter();
  return {
    openRepo: () => new Repo({ backend: new SubductionBackend({ storage }) }),
  };
};
