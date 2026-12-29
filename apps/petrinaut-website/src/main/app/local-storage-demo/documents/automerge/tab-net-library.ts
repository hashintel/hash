import { openNetLibrary } from "./open-net-library";
import { tabRepo } from "./tab-repo";

import type { NetLibrary } from "../net-library";
import type { Repo } from "@automerge/automerge-repo/slim";

const libraries = new WeakMap<Repo, Promise<NetLibrary>>();

/**
 * This tab's library: the nets of this browser profile, in this tab's
 * Automerge repo. Every caller gets the same one.
 */
export const openTabNetLibrary = async (): Promise<NetLibrary> => {
  const repo = await tabRepo();
  let library = libraries.get(repo);
  if (library === undefined) {
    library = openNetLibrary(repo, window.localStorage);
    libraries.set(repo, library);
  }
  return library;
};
