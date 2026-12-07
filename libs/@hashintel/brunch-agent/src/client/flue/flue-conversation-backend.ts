import { admissionError, admissionOutcome } from "@local/flue-aisdk-transport";

import { brunchSubmittedUserMessage } from "../brunch-panel-transport/submitted-user-message";
import { ConversationSendRefusal } from "../conversation/send-refusal";
import { createInBandBrowserCalls } from "../tools/in-band-browser-call";
import { observeConversation } from "./observe-conversation";

import type { ConversationBackend } from "../conversation/conversation-backend";
import type { ConversationSend } from "../conversation/reduce-conversation";
import type { ObserveConversationOptions } from "./observe-conversation";
import type {
  BrowserContext,
  PetrinautSubmissionContext,
} from "@hashintel/brunch-agent";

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
export type FlueConversationBackend =
  ConversationBackend<PetrinautSubmissionContext> & {
    readonly close: () => void;
  };

/**
 * A send's delivery key, in the chat transport's format so a send from either
 * path names the same message, and within the server's 256-character limit.
 */
const deliveryKeyOf = (kind: string, messageId: string): string => {
  const key = `ai-sdk:${kind}:${messageId}`;
  if (Array.from(key).length > 256) {
    throw new Error("The submitted message identity is too long.");
  }
  return key;
};

/** The framed message and its delivery key; a send that cannot be framed is never sent. */
const deliveryOf = (send: ConversationSend<PetrinautSubmissionContext>) => {
  try {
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
    return {
      idempotencyKey: deliveryKeyOf(message.kind, send.messageId),
      message,
    };
  } catch (error) {
    throw new ConversationSendRefusal("not-admitted", { cause: error });
  }
};

/**
 * Brunch's conversation backend on Flue: the observed record, a send that
 * resolves on admission without following the turn, and the in-band browser
 * calls. A failed send is classified by the chat transport's admission rules:
 * refused as `not-admitted` only when the failure proves the message never
 * arrived, resolved with the earlier submission when its delivery key already
 * names one, and refused as `unconfirmed` otherwise. After an admission while
 * the observation holds no record yet (absent, or its first read still in
 * flight), it asks the server once more, since the observation would not see
 * the conversation appear.
 *
 * Flue's abort takes no submission: it ends all of the conversation's work.
 * So a Stop first lets any send of this page still being admitted land (an
 * abort before it would find nothing running and the admitted reply would run
 * on), then goes out only if still wanted. A window remains between that
 * check and the abort, in which a later submission can start and be stopped.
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

  // This page's sends whose admission has not answered yet.
  const admissions = new Set<Promise<unknown>>();

  const admit = async (
    delivery: ReturnType<typeof deliveryOf>,
  ): Promise<string> => {
    try {
      const { submissionId } = await client.send({
        ...delivery,
        initialData: { binding },
      });
      return submissionId;
    } catch (error) {
      const refusal = admissionError(error, undefined);
      const { failure } = refusal;
      const outcome = admissionOutcome(failure);
      if (outcome !== "admitted" || failure.kind !== "submission-conflict") {
        throw new ConversationSendRefusal(
          outcome === "not-admitted" ? "not-admitted" : "unconfirmed",
          { cause: refusal },
        );
      }
      return failure.submissionId;
    }
  };

  return {
    observe: (listener) => {
      const unsubscribe = observation.subscribe(() =>
        listener(observation.getSnapshot()),
      );
      listener(observation.getSnapshot());
      return unsubscribe;
    },
    submit: async (send) => {
      const admission = admit(deliveryOf(send));
      admissions.add(admission);
      const forget = () => admissions.delete(admission);
      admission.then(forget, forget);
      const submissionId = await admission;
      if (observation.getSnapshot().record === undefined) {
        observation.refresh();
      }
      return { submissionId };
    },
    stop: async (_submissionId, { stillWanted }) => {
      await Promise.allSettled(admissions);
      if (!stillWanted()) return "withdrawn";
      const { aborted } = await client.abort();
      return aborted ? "stop-requested" : "already-settled";
    },
    browserCalls: { run: calls.run },
    close: () => observation.close(),
  };
};
