import { brunchSubmittedUserMessage } from "../brunch-panel-transport/submitted-user-message";
import { createInBandBrowserCalls } from "../tools/in-band-browser-call";
import { observeConversation } from "./observe-conversation";

import type { ConversationBackend } from "../conversation/conversation-backend";
import type { ObserveConversationOptions } from "./observe-conversation";
import type { BrowserContext } from "@hashintel/brunch-agent";

type InBandBrowserCallOptions = Parameters<typeof createInBandBrowserCalls>[0];

export type FlueConversationBackendOptions = ObserveConversationOptions &
  Pick<InBandBrowserCallOptions, "actorKey" | "legacyActorHeader" | "fetch"> & {
    /** The document and conversation this page is bound to, sent with each message. */
    readonly binding: BrowserContext["binding"];
    /** What the in-band browser calls need of the page, as `createInBandBrowserCalls` takes them. */
    readonly browserCalls: Pick<
      InBandBrowserCallOptions,
      "metadataFor" | "prepareInput" | "admit" | "acceptsRevision"
    >;
  };

/** A conversation backend that also lets go of its observation. */
export type FlueConversationBackend = ConversationBackend & {
  readonly close: () => void;
};

/**
 * Brunch's conversation backend on Flue: the observed record, a send that
 * resolves on admission without following the turn, and the in-band browser
 * calls. After a send into a conversation the observation shows as absent,
 * it asks the server once more, since the observation would not see the
 * conversation appear.
 */
export const createFlueConversationBackend = (
  options: FlueConversationBackendOptions,
): FlueConversationBackend => {
  const { client, binding } = options;
  const observation = observeConversation(options);
  const calls = createInBandBrowserCalls({
    ...options.browserCalls,
    client: Promise.resolve(client),
    actorKey: options.actorKey,
    legacyActorHeader: options.legacyActorHeader,
    fetch: options.fetch,
    binding,
  });

  return {
    observe: (listener) => {
      const unsubscribe = observation.subscribe(() =>
        listener(observation.getSnapshot()),
      );
      listener(observation.getSnapshot());
      return unsubscribe;
    },
    submit: async (send) => {
      const { message } = brunchSubmittedUserMessage(
        [
          {
            id: send.messageId,
            role: "user",
            parts: [{ type: "text", text: send.text }],
          },
        ],
        send.context,
      );
      const admission = await client.send({
        idempotencyKey: `ai-sdk:${message.kind}:${send.messageId}`,
        message,
        initialData: { binding },
      });
      if (observation.getSnapshot().phase === "absent") {
        observation.refresh();
      }
      return { submissionId: admission.submissionId };
    },
    browserCalls: { run: calls.run },
    close: () => observation.close(),
  };
};
