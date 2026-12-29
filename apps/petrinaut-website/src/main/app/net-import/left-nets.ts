import {
  readBrowserStorage,
  removeBrowserStorage,
  writeBrowserStorage,
} from "../local-storage-demo/browser-storage";

/**
 * The local storage key that holds the ids of the saved nets a visitor chose
 * not to import, as a JSON list.
 */
export const leftNetsKey = "petrinaut-website:nets-left-in-local-storage";

/** The ids of the saved nets the visitor chose not to import. */
export const readLeftNets = (storage: Storage): string[] => {
  const raw = readBrowserStorage(storage, leftNetsKey);
  if (raw === null) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === "string")
      : [];
  } catch {
    return [];
  }
};

/**
 * Records a visitor's answer: the nets they chose to leave are remembered, so
 * that they are not asked about them again, and the nets they imported are
 * no longer among the nets left. A browser that refuses the write asks again.
 */
export const recordAnswer = (
  storage: Storage,
  answer: {
    readonly left: readonly string[];
    readonly imported: readonly string[];
  },
): void => {
  const before = readLeftNets(storage);
  const imported = new Set(answer.imported);
  const after = [...new Set([...before, ...answer.left])].filter(
    (id) => !imported.has(id),
  );
  if (after.length === 0) {
    if (before.length > 0) {
      removeBrowserStorage(storage, leftNetsKey);
    }
    return;
  }
  if (after.join() !== before.join()) {
    writeBrowserStorage(storage, leftNetsKey, JSON.stringify(after));
  }
};
