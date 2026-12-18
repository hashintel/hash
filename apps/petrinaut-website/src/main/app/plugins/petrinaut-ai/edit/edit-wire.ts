/**
 * What Petrinaut AI's plugin and its edit endpoint send each other: one
 * request to write the text of an input of the editor, and the answer.
 */
import { z } from "zod";

/** The guidance of an input: what its text is, and the names it can use. */
const maxGuidanceLength = 40_000;
/** One turn: the request with the text of the input, or a text already written. */
const maxMessageLength = 80_000;
/** The request, then each text the editor's check did not pass with what the check said. */
const maxMessages = 16;

export const editWireRequestSchema = z.object({
  guidance: z.string().max(maxGuidanceLength),
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().max(maxMessageLength),
      }),
    )
    .min(1)
    .max(maxMessages),
});

export type EditWireRequest = z.infer<typeof editWireRequestSchema>;

/**
 * The answer, which is also what the model is asked to write. `text` is empty
 * where `kind` is `declined`, and `note` then says why.
 */
export const editWireReplySchema = z.object({
  kind: z.enum(["edit", "declined"]),
  text: z.string(),
  note: z.string(),
});

export type EditWireReply = z.infer<typeof editWireReplySchema>;
