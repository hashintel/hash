import { z } from "zod";

import {
  brunchSignals,
  petrinautUserMessageText,
  projectBrunchMessageMetadata,
} from "@hashintel/brunch-agent";
import { createFlueAiSdkAdapter } from "@local/flue-aisdk-transport";

import { transcriptToolOutput } from "../client-tools/call-element-ids";
import { canonicalPetrinautClientToolNames } from "./tools/brunch-client-tools";

import type {
  PetrinautAiMessage,
  PetrinautAiMessageMetadata,
} from "../ui/chat/ai-assistant-panel";
import type {
  FlueAiSdkAdapter,
  FlueAiSdkAdapterConfig,
} from "@local/flue-aisdk-transport";
import type { ChatTransport, UIMessage, UIMessageChunk } from "ai";

export type BrunchFlueAdapter = FlueAiSdkAdapter<PetrinautAiMessage>;

/**
 * Validates the metadata Brunch sends against Petrinaut's message type, which
 * Petrinaut declares but does not check at runtime. Keys Petrinaut does not
 * render are dropped rather than rejected, so agents may add metadata freely.
 */
const petrinautMessageMetadataSchema = z.object({
  source: z.literal("voice").optional(),
  ledgerComments: z.literal(true).optional(),
  stopped: z.literal(true).optional(),
  failed: z.literal(true).optional(),
  voiceToolCallIds: z.array(z.string()).optional(),
  toolCallId: z.string().optional(),
} satisfies Record<
  keyof PetrinautAiMessageMetadata,
  z.ZodType
>) satisfies z.ZodType<PetrinautAiMessageMetadata>;

/** A reopened user turn shows the human's text, never its host framing. */
const withHumanUserText = (message: PetrinautAiMessage): PetrinautAiMessage =>
  message.role === "user"
    ? {
        ...message,
        parts: message.parts.map((part) =>
          part.type === "text"
            ? { ...part, text: petrinautUserMessageText(part.text) }
            : part,
        ),
      }
    : message;

/**
 * A settled tool part as the transcript shows it: the browser's own output,
 * with what the call's short element IDs resolved to kept for its readers.
 */
const withTranscriptOutput = (
  part: PetrinautAiMessage["parts"][number],
): PetrinautAiMessage["parts"][number] =>
  "toolCallId" in part && part.state === "output-available"
    ? // Unchecked, as the AI SDK takes streamed tool outputs.
      ({
        ...part,
        output: transcriptToolOutput(part.toolCallId, part.output),
      } as typeof part)
    : part;

/** A live stream whose settled tool outputs the transcript reads as `withTranscriptOutput` does. */
const withTranscriptOutputs = (
  stream: ReadableStream<UIMessageChunk>,
): ReadableStream<UIMessageChunk> =>
  stream.pipeThrough(
    new TransformStream<UIMessageChunk, UIMessageChunk>({
      transform: (chunk, controller) => {
        controller.enqueue(
          chunk.type === "tool-output-available"
            ? {
                ...chunk,
                output: transcriptToolOutput(chunk.toolCallId, chunk.output),
              }
            : chunk,
        );
      },
    }),
  );

const withTranscriptTransport = (
  transport: ChatTransport<PetrinautAiMessage>,
): ChatTransport<PetrinautAiMessage> => ({
  sendMessages: async (options) =>
    withTranscriptOutputs(await transport.sendMessages(options)),
  reconnectToStream: async (options) => {
    const stream = await transport.reconnectToStream(options);
    return stream === null ? null : withTranscriptOutputs(stream);
  },
});

/** Petrinaut's projection of one Brunch conversation, live and reopened. */
export const createBrunchFlueAdapter = (
  tools: Pick<
    FlueAiSdkAdapterConfig<UIMessage>,
    "clientToolNames" | "dynamicClientToolNames" | "mapClientToolInput"
  >,
  reporting: Pick<
    FlueAiSdkAdapterConfig<UIMessage>,
    "onInvalidReopenedMetadata"
  > = {},
): BrunchFlueAdapter => {
  const adapter = createFlueAiSdkAdapter<PetrinautAiMessage>({
    ...tools,
    ...reporting,
    // Unwrapped below, where each output's tool call is known, so what its
    // short element IDs resolved to stays readable.
    metadataSchema: petrinautMessageMetadataSchema,
    projectMetadata: projectBrunchMessageMetadata,
    userSignalTags: new Set([brunchSignals.ledgerComments]),
  });
  return {
    chatTransport: (options) =>
      withTranscriptTransport(adapter.chatTransport(options)),
    // A reopened comment turn is marked from its stored signal, as the live
    // submission was marked by the composer.
    reopen: (history) => {
      const commentTurnIds = new Set(
        history.messages.flatMap(({ id, signal }) =>
          signal?.tagName === brunchSignals.ledgerComments ? [id] : [],
        ),
      );
      return adapter.reopen(history).map((message) => {
        const shown = {
          ...message,
          parts: message.parts.map(withTranscriptOutput),
        };
        return commentTurnIds.has(shown.id)
          ? { ...shown, metadata: { ledgerComments: true } }
          : withHumanUserText(shown);
      });
    },
  };
};

/** The adapter for a panel that renders only Petrinaut's canonical tools. */
export const canonicalBrunchFlueAdapter = createBrunchFlueAdapter({
  clientToolNames: canonicalPetrinautClientToolNames,
});
