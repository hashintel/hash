import type {
  AutomergeUrl,
  DocHandle,
  Repo,
} from "@automerge/automerge-repo/slim";

/**
 * The document at `url`, or `undefined` when neither this browser nor a tab
 * it is connected to holds it. Rejects when the lookup itself fails, as it
 * does when the browser's storage cannot be read.
 */
export const findDocument = async <T>(
  repo: Repo,
  url: AutomergeUrl,
): Promise<DocHandle<T> | undefined> => {
  try {
    return await repo.find<T>(url);
  } catch (error) {
    // `find` rejects for every outcome but a ready document. The query of
    // the same document says which one it was.
    if (repo.query<T>(url).state().status !== "unavailable") {
      throw error;
    }
    return undefined;
  }
};
