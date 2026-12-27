import { createOpenAI } from "@ai-sdk/openai";
import { generateText, Output } from "ai";

import { editWireReplySchema } from "../src/main/app/plugins/petrinaut-ai/edit/edit-wire.js";
import { createEditHandler } from "../src/main/app/plugins/petrinaut-ai/server/edit-handler.js";
import { stockAssistantModel } from "../src/shared/stock-assistant-model.js";

declare const process: { env: Record<string, string | undefined> };

/**
 * API endpoint that writes the text of one input of the editor: Petrinaut AI
 * sends a request from a code editor or an expression field, and the model's
 * answer goes back as JSON. The plugin has the request's check judge the
 * text and asks again where it does not pass, four times at most, so one
 * user request can call this a few times.
 */
export default {
  fetch: createEditHandler({
    environment: process.env,
    generate: async ({ apiKey, system, messages }, abortSignal) =>
      (
        await generateText({
          model: createOpenAI({ apiKey })(
            process.env.PETRINAUT_AI_MODEL ?? stockAssistantModel.id,
          ),
          system,
          messages,
          abortSignal,
          output: Output.object({ schema: editWireReplySchema }),
          // The text of one input: an answer is never longer than this.
          maxOutputTokens: 16_000,
          // The user waits on the request line, and the editor's check
          // catches a text that is wrong.
          providerOptions: { openai: { reasoningEffort: "low" } },
        })
      ).output,
  }),
};
