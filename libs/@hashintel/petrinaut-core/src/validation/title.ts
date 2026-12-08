import { z } from "zod";

/**
 * The title of a net object: optional free text for readers, shown in lists
 * and cards. No code reads it and nothing has to be unique about it. An
 * object without one goes by its name.
 */
export const titleSchema = z.string().trim().min(1).optional().meta({
  description:
    "Optional free text for readers, shown in lists and cards in place of the name. Code never reads it. Omit it when the name says enough.",
});

/**
 * What a reader calls an object: its title, or its name when it has none.
 */
export const entityLabel = (entity: { name: string; title?: string }): string =>
  entity.title ?? entity.name;
