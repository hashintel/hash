import { z } from "zod";

import type { ChangeDetails } from "@hashintel/petrinaut-core";

/**
 * A field another program wrote in a shape of its own is left out, and the
 * rest is read.
 */
const changeDetailsSchema = z.object({
  author: z
    .object({ id: z.string(), name: z.string() })
    .optional()
    .catch(undefined),
  action: z.string().optional().catch(undefined),
});

/** The message a change to a document carries: who made it and how, as JSON. */
export const messageOf = ({ author, action }: ChangeDetails): string =>
  JSON.stringify({ author, action });

/** What the message of a change says of it: nothing for one written elsewhere. */
export const detailsIn = (message: string | null): ChangeDetails => {
  if (message === null) {
    return {};
  }
  try {
    return changeDetailsSchema.catch({}).parse(JSON.parse(message));
  } catch {
    return {};
  }
};
