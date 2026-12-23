import { createOpenAI } from "@ai-sdk/openai";
import {
  convertToModelMessages,
  createProviderRegistry,
  safeValidateUIMessages,
  streamText,
  type ToolSet,
  type UIMessage,
} from "ai";
import { z } from "zod";

import { petrinautAiTools } from "@hashintel/petrinaut-core";

import {
  createAssistantRequestGuard,
  jsonResponse,
  logAssistantFailure,
} from "../src/main/app/plugins/petrinaut-ai/server/assistant-request-guard.js";
import { petrinautAiPrompt } from "../src/main/app/plugins/petrinaut-ai/server/petrinaut-ai-prompt.js";
import {
  showTourTool,
  showTourToolName,
} from "../src/main/app/plugins/petrinaut-ai/tour/show-tour-tool.js";
import { stockAssistantModel } from "../src/shared/stock-assistant-model.js";

declare const process: {
  env: Record<string, string | undefined>;
};

const requestSchema = z.object({
  id: z.string().optional(),
  messages: z.unknown(),
});

/** Petrinaut's tools, and the one of Petrinaut AI itself. */
const tools = { ...petrinautAiTools, [showTourToolName]: showTourTool };

const validationTools = Object.fromEntries(
  Object.entries(tools).map(([toolName, aiTool]) => [
    toolName,
    {
      description: aiTool.description,
      inputSchema: aiTool.inputSchema,
      outputSchema: z.unknown(),
    },
  ]),
) satisfies ToolSet;

const guard = createAssistantRequestGuard();

const validationErrorBody = (
  error: unknown,
): { error: string; detail?: string } =>
  process.env.VERCEL_ENV === "production" || !(error instanceof Error)
    ? { error: "Invalid chat messages" }
    : { error: "Invalid chat messages", detail: error.message };

/**
 * API endpoint to proxy requests for AI assistance to OpenAI.
 *
 * Exported via a default `{ fetch }` object so Vercel's Node.js runtime treats
 * this as a Web fetch handler and hands us a `Request`. Without this opt-in,
 * the default export is invoked with a Node.js `IncomingMessage`, whose
 * `headers` is a plain object (no `.get(...)` method) and would crash the
 * guard.
 *
 * See https://vercel.com/changelog/node-js-vercel-functions-now-support-fetch-web-handlers
 */
const fetch = async (request: Request): Promise<Response> => {
  const guarded = await guard(request, process.env);
  if (guarded instanceof Response) {
    return guarded;
  }
  const { apiKey, body } = guarded;

  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    logAssistantFailure("Rejected invalid chat request", {
      error: parsed.error,
    });
    return jsonResponse({ error: "Invalid chat request" }, { status: 400 });
  }

  const validatedMessages = await safeValidateUIMessages<UIMessage>({
    messages: parsed.data.messages,
    tools: validationTools,
  });

  if (!validatedMessages.success) {
    logAssistantFailure("Rejected invalid chat messages", {
      error: validatedMessages.error,
    });
    return jsonResponse(validationErrorBody(validatedMessages.error), {
      status: 400,
    });
  }

  const openai = createOpenAI({ apiKey });
  const registry = createProviderRegistry({ openai });
  const modelId = process.env.PETRINAUT_AI_MODEL ?? stockAssistantModel.id;

  const result = streamText({
    model: registry.languageModel(`openai:${modelId}`),
    system: petrinautAiPrompt,
    messages: await convertToModelMessages(validatedMessages.data, { tools }),
    tools,
    providerOptions: {
      openai: {
        reasoningEffort:
          process.env.PETRINAUT_AI_REASONING_EFFORT ??
          stockAssistantModel.reasoningEffort,
        reasoningSummary: "auto",
        textVerbosity: "medium",
      },
    },
    onError: ({ error }) => {
      logAssistantFailure("AI stream error", { error });
    },
  });

  // `streamText`'s own `onError` only logs server-side — the
  // `toUIMessageStreamResponse` `onError` is what propagates a visible error
  // chunk to the client so `useChat` can surface a failure instead of just
  // quietly transitioning the status back to `"ready"` on a truncated stream.
  return result.toUIMessageStreamResponse({
    sendReasoning: true,
    onError: (error) => {
      logAssistantFailure("AI response error", { error });
      return error instanceof Error ? error.message : "AI request failed";
    },
  });
};

export default { fetch };
