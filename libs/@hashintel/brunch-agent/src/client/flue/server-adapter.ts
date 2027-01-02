import { admissionError, admissionOutcome } from "@local/flue-aisdk-transport";

import { SubmitRefusal } from "../session/server-adapter";
import { createInBandBrowserCalls } from "../tools/in-band-browser-call";
import { observeFlue } from "./observe";
import { frameUserSubmission } from "./submitted-user-message";

import type { ServerAdapter } from "../session/server-adapter";
import type { CommittedConversation } from "../session/server-record";
import type { LocalSend } from "../session/transition";
import type { ObserveFlueOptions } from "./observe";
import type {
  BrowserContext,
  PetrinautSubmissionContext,
} from "@hashintel/brunch-agent";

type InBandBrowserCallOptions = Parameters<typeof createInBandBrowserCalls>[0];

export type FlueServerAdapterOptions = ObserveFlueOptions &
  Pick<InBandBrowserCallOptions, "actorKey" | "legacyActorHeader" | "fetch"> & {
    /** The document and conversation this page is bound to, sent with each message. */
    readonly binding: BrowserContext["binding"];
    /** What the in-band browser calls need of the page, as `createInBandBrowserCalls` takes them. */
    readonly browserCalls: Pick<
      InBandBrowserCallOptions,
      | "metadataFor"
      | "prepareInput"
      | "admit"
      | "acceptsRevision"
      | "forgetCall"
    >;
  };

/**
 * A server adapter that also gives its observation's committed conversation
 * and lets go of that observation.
 */
export type FlueServerAdapter = ServerAdapter<PetrinautSubmissionContext> & {
  readonly committed: CommittedConversation;
  /** Claims an issued call that a card runs itself, such as the draft. */
  readonly claim: ReturnType<typeof createInBandBrowserCalls>["claim"];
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
const deliveryOf = (send: LocalSend<PetrinautSubmissionContext>) => {
  try {
    const { message } = frameUserSubmission(
      [
        {
          id: send.messageId,
          role: "user",
          parts: [{ type: "text", text: send.text }],
          // Only a turn marked as comments is framed as the comment signal.
          ...(send.ledgerComments === true
            ? { metadata: { ledgerComments: true } }
            : {}),
        },
      ],
      send.context,
    );
    return {
      idempotencyKey: deliveryKeyOf(message.kind, send.messageId),
      message,
    };
  } catch (error) {
    throw new SubmitRefusal("not-admitted", { cause: error });
  }
};

/**
 * Brunch's server adapter on Flue: the observed record, a send that
 * resolves on admission without following the turn, and the in-band browser
 * calls. A failed send is classified by the chat transport's admission rules:
 * refused as `not-admitted` only when the failure proves the message never
 * arrived, resolved with the earlier submission when its delivery key already
 * names one, and refused as `unconfirmed` otherwise. After an admission while
 * the observation holds no record yet (absent, or its first read still in
 * flight), it asks the server once more, since the observation would not see
 * the conversation appear. Flue's observation gives up on a 400 or a run of
 * refused credentials, so an admission, an answered Stop and `reconnect` each
 * start a failed one again, once; one still retrying by itself is left alone.
 *
 * Flue's abort takes no submission: it ends all of the conversation's work
 * as it stands. An abort before a send of this page is admitted would find
 * nothing of it running, and its reply would run on, so the store asks for a
 * Stop once, only after every send pending when it was pressed (or the page
 * left) is answered, its automatic repeat included, and only if one of them
 * was admitted or a submission known unsettled then (on leaving, only this
 * page's own) is still unsettled: one abort ends them all, whichever of them
 * was admitted. Leaving while a pressed Stop is pending asks for a second
 * abort only for this page's work the pressed one does not hold, such as a
 * retry made after the press, which an abort already sent may have missed.
 * This backend does not wait for any send
 * itself, so a retry made after the Stop does not hold it back. It checks
 * `stillWanted` just before the abort and withdraws the Stop if its reason
 * is gone. A submission admitted from elsewhere while the abort is in flight
 * may still be stopped with the rest.
 */
export const createFlueServerAdapter = (
  options: FlueServerAdapterOptions,
): FlueServerAdapter => {
  const { client, binding } = options;
  const observation = observeFlue(options);
  const calls = createInBandBrowserCalls({
    ...options.browserCalls,
    client: Promise.resolve(client),
    actorKey: options.actorKey,
    legacyActorHeader: options.legacyActorHeader,
    fetch: options.fetch,
    binding,
  });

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
        throw new SubmitRefusal(
          outcome === "not-admitted" ? "not-admitted" : "unconfirmed",
          { cause: refusal },
        );
      }
      return failure.submissionId;
    }
  };

  const reconnect = () => {
    if (observation.getSnapshot().phase === "error") observation.refresh();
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
      const submissionId = await admit(deliveryOf(send));
      if (observation.getSnapshot().record === undefined) {
        observation.refresh();
      } else {
        reconnect();
      }
      return { submissionId };
    },
    stop: async ({ stillWanted }) => {
      if (!stillWanted()) return "withdrawn";
      const { aborted } = await client.abort();
      reconnect();
      return aborted ? "stop-requested" : "already-settled";
    },
    reconnect,
    browserCalls: { run: calls.run },
    committed: observation.committed,
    claim: calls.claim,
    close: () => observation.close(),
  };
};
