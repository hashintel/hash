import {
  textEditMessages,
  writeUntilChecked,
  type CheckedText,
  type TextEditReply,
  type TextEditRequest,
} from "@hashintel/petrinaut/ui/plugin";

import { editWireReplySchema, type EditWireRequest } from "./edit-wire";

const failureOf = async (response: Response): Promise<string> => {
  if (response.status === 429) {
    return "Petrinaut AI has too many requests. Try again in a minute.";
  }
  const body: unknown = await response.json().catch(() => null);
  const reason =
    typeof body === "object" && body !== null && "error" in body
      ? String(body.error)
      : `status ${response.status}`;
  return `Petrinaut AI could not answer: ${reason}.`;
};

/**
 * Asks Petrinaut AI's edit endpoint once for the text of an input, with what
 * the editor's check says of the text the input holds and of each text
 * written so far. It throws with a message for the user where the endpoint
 * fails, and with what the request's signal was aborted with where the user
 * stops the request.
 */
const askEndpoint = async (
  endpoint: string,
  request: TextEditRequest,
  checked: {
    problems: readonly string[];
    previous: readonly CheckedText[];
  },
): Promise<TextEditReply> => {
  const { system, messages } = textEditMessages(request, checked);
  const wireRequest: EditWireRequest = { guidance: system, messages };

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(wireRequest),
      signal: request.signal,
    });
  } catch (error) {
    request.signal.throwIfAborted();
    throw new Error("Petrinaut AI could not be reached.", { cause: error });
  }

  if (!response.ok) {
    throw new Error(await failureOf(response));
  }

  const reply = editWireReplySchema.safeParse(
    await response.json().catch(() => null),
  );
  if (!reply.success) {
    throw new Error("Petrinaut AI answered in a form the editor cannot read.");
  }

  const { kind, text, note } = reply.data;
  return kind === "declined" ? { kind, note } : { kind, text, note };
};

/**
 * Writes the text of an input with Petrinaut AI: it asks the edit endpoint,
 * has the request's check judge what comes back, and asks again with what
 * the check said until a text passes or the attempts run out. The editor
 * marks a last text that does not pass, as it marks what is typed.
 */
export const requestEdit = (
  endpoint: string,
  request: TextEditRequest,
): Promise<TextEditReply> =>
  writeUntilChecked({
    request,
    write: (checked) => askEndpoint(endpoint, request, checked),
  });
