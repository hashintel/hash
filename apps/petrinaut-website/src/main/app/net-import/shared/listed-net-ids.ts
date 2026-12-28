import type { NetLibrary } from "../../local-storage-demo/documents/net-library";

/** The ids of the nets `library` lists now. */
export const listedNetIds = (library: NetLibrary): Set<string> =>
  new Set(library.nets.get().map(({ id }) => id));
