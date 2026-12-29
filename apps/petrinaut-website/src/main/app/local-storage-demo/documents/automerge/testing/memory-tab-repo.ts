import { refusingRepo } from "./memory-storage";

import type { Repo } from "@automerge/automerge-repo/slim";

let tab: ReturnType<typeof refusingRepo> | undefined;
let refusal: Error | undefined;

/**
 * Stands in for `../tab-repo` where there is no IndexedDB, as under jsdom: one
 * repo kept in memory, with no other tabs.
 */
export const tabRepo = async (): Promise<Repo> => {
  if (refusal !== undefined) {
    throw refusal;
  }
  tab ??= refusingRepo();
  return tab.repo;
};

/** Makes the repo refuse to open, as it does in a browser whose storage is blocked. */
export const blockTabRepo = (error: Error) => {
  refusal = error;
};

/** Makes the repo fail every write from now on with `error`, as a browser does when its storage is full. */
export const refuseTabRepoWrites = (error: Error) => {
  tab ??= refusingRepo();
  tab.refuse(error);
};

/** Drops the repo, so the next test opens its nets without the last one's documents. */
export const forgetTabRepo = () => {
  tab = undefined;
  refusal = undefined;
};
