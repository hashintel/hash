import type { UnreadableNet } from "../stored-net";

/** At most this many unreadable entries are named, the rest are counted. */
const namedUnreadable = 3;

const namesOf = (unreadable: readonly UnreadableNet[]): string => {
  const names = unreadable
    .slice(0, namedUnreadable)
    .map((entry) =>
      entry.title === null || entry.title.trim() === ""
        ? "an entry without a title"
        : `“${entry.title}”`,
    );
  const more = unreadable.length - names.length;
  return more > 0 ? `${names.join(", ")} and ${more} more` : names.join(", ");
};

/**
 * What a visitor is told about the saved entries this build cannot read: how
 * many there are, that they stay as they are, and their titles.
 */
export const unreadableNotice = (
  unreadable: readonly UnreadableNet[],
): string =>
  `${
    unreadable.length === 1
      ? "1 saved net can’t be read by this version of Petrinaut. It stays in this browser as it is: "
      : `${unreadable.length} saved nets can’t be read by this version of Petrinaut. They stay in this browser as they are: `
  }${namesOf(unreadable)}.`;
