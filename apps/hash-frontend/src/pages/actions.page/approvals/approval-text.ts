import { differenceInMinutes } from "date-fns";

/**
 * Two lines of a request's context for its row: the first line as it is, then the rest run together, so an email shows
 * its subject and how its body opens rather than the blank line between them.
 */
export const getApprovalPreview = (context: string) => {
  const [first = "", ...rest] = context
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  return rest.length > 0 ? `${first}\n${rest.join(" ")}` : first;
};

export type Expiry = { label: string; state: "later" | "soon" | "expired" };

/**
 * When a request expires, in the largest whole unit: "Expires in 5h", "Expires in 6d". It's `soon` within a day, and
 * `expired` from the moment it stops taking an answer. A request without an expiry has none.
 */
export const getExpiry = (
  expiresAt: string | undefined,
  now: Date,
): Expiry | null => {
  if (!expiresAt) {
    return null;
  }

  const expiresOn = new Date(expiresAt);

  if (expiresOn <= now) {
    return { label: "Expired", state: "expired" };
  }

  const minutes = differenceInMinutes(expiresOn, now);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);

  return {
    label: `Expires in ${days > 0 ? `${days}d` : hours > 0 ? `${hours}h` : minutes > 0 ? `${minutes}m` : "<1m"}`,
    state: days === 0 ? "soon" : "later",
  };
};

/** How long until the next of these expiries still to come, in milliseconds, or `null` if none is. */
export const getNextExpiryDelay = (
  expiries: (string | undefined)[],
  now: Date,
): number | null => {
  const delays = expiries.flatMap((expiresAt) => {
    const delay = expiresAt ? Date.parse(expiresAt) - now.getTime() : NaN;

    return delay > 0 ? [delay] : [];
  });

  return delays.length > 0 ? Math.min(...delays) : null;
};
