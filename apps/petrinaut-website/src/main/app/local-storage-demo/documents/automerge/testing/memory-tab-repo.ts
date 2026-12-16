import { Repo } from "@automerge/automerge-repo/slim";

let repo: Repo | undefined;

/**
 * Stands in for `../tab-repo` where there is no IndexedDB, as under jsdom: one
 * repo kept in memory, with no other tabs.
 */
export const tabRepo = async (): Promise<Repo> => {
  repo ??= new Repo();
  return repo;
};

/** Drops the repo, so the next test opens its nets without the last one's documents. */
export const forgetTabRepo = () => {
  repo = undefined;
};
