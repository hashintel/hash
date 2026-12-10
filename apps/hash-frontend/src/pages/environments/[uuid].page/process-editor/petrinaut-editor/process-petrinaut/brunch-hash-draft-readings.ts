import {
  type HashDraftReadingsInput,
  hashDraftReadingsRoute,
  parseHashDraftReadings,
} from "@hashintel/brunch-agent";

/**
 * Asks Brunch at `origin` for the readings of an unsent draft, as the
 * signed-in person: a `POST` of only `{ draft }` with their HASH session
 * cookie, cancelled through `signal`. Any answer but readings rejects, so a
 * refused or failed request is never taken for a draft with nothing to ask
 * about; the draft's words are not part of any error.
 */
export const createHashDraftReadingsRequest =
  (origin: string) =>
  async ({ draft }: HashDraftReadingsInput, signal: AbortSignal) => {
    const response = await fetch(`${origin}${hashDraftReadingsRoute}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ draft }),
      credentials: "include",
      signal,
    });
    if (!response.ok) {
      throw new Error(
        `The Brunch draft-readings request failed with status ${response.status}`,
      );
    }
    return parseHashDraftReadings(await response.json());
  };
