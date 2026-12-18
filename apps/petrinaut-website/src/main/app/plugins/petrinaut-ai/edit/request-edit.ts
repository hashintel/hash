import {
  assistantEditMessages,
  type AssistantEditReply,
  type AssistantEditRequest,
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
 * Asks Petrinaut AI's edit endpoint for the text of an input. It throws with
 * a message for the user where the endpoint fails, and with what the
 * request's signal was aborted with where the user stops the request.
 */
export const requestEdit = async (
  endpoint: string,
  request: AssistantEditRequest,
): Promise<AssistantEditReply> => {
  const { system, messages } = assistantEditMessages(request);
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
