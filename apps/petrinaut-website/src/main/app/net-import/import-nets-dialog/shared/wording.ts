import type { SDCPN } from "@hashintel/petrinaut-core";

/** A count with its noun: "1 net", "12 nets". */
export const countOf = (count: number, noun: string): string =>
  `${count} ${count === 1 ? noun : `${noun}s`}`;

const dayInMilliseconds = 86_400_000;

const startOfDay = (time: number): number =>
  new Date(time).setHours(0, 0, 0, 0);

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

const dateAndTimeFormat = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
});

/**
 * When a net was last edited, as a visitor would say it: "Edited today",
 * "Edited 3 days ago", "Edited 12 Mar 2026". Null when the time cannot be
 * read.
 */
export const editedLabel = (
  lastUpdated: string,
  now: number,
): string | null => {
  const edited = new Date(lastUpdated).getTime();
  if (Number.isNaN(edited)) {
    return null;
  }
  const days = Math.round(
    (startOfDay(now) - startOfDay(edited)) / dayInMilliseconds,
  );
  if (days <= 0) {
    return "Edited today";
  }
  if (days === 1) {
    return "Edited yesterday";
  }
  if (days < 14) {
    return `Edited ${days} days ago`;
  }
  if (days < 56) {
    return `Edited ${Math.floor(days / 7)} weeks ago`;
  }
  return `Edited ${dateFormat.format(edited)}`;
};

/** The day and time a net was last edited, or null when it cannot be read. */
export const editedOn = (lastUpdated: string): string | null => {
  const edited = new Date(lastUpdated).getTime();
  return Number.isNaN(edited) ? null : dateAndTimeFormat.format(edited);
};

/** How large a net is, by what a visitor sees on its canvas. */
export const sizeLabel = (definition: SDCPN): string =>
  `${countOf(definition.places.length, "place")} · ${countOf(definition.transitions.length, "transition")}`;

/** The title to show for a net, which may have been saved without one. */
export const titleOf = (net: { title: string }): string =>
  net.title.trim() === "" ? "Untitled net" : net.title;
