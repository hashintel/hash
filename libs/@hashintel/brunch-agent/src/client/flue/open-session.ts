import { browserToolFacts } from "../../petrinaut/browser-executed-tools";
import {
  brunchLiveToolStream,
  createBrunchFlueClient,
} from "../brunch-flue-client";
import { createConversationSource } from "../conversation/conversation-source";
import { createConversationStore } from "../conversation/conversation-store";
import { createFlueConversationBackend } from "./flue-conversation-backend";

import type { BrunchConnection, BrunchFetch } from "../brunch-flue-client";
import type { ExecuteBrowserCall } from "../conversation/browser-call-runner";
import type { ConversationApprovals } from "../conversation/conversation-approvals";
import type { ConversationSource } from "../conversation/conversation-view";
import type { InBandBrowserCallAdmission } from "../tools/in-band-browser-call";
import type { FlueConversationBackendOptions } from "./flue-conversation-backend";
import type {
  BrowserContext,
  PetrinautSubmissionContext,
} from "@hashintel/brunch-agent";

/** An approval coordinator as a session owns it: the gate the store shows and answers, and its end. */
export type ConversationSessionCoordinator = Omit<
  ConversationApprovals,
  "optionsFor"
> & {
  /** Settles every approval still waiting as stopped, and refuses new ones. */
  readonly close: () => void;
};

export type ConversationSessionOptions<
  Coordinator extends ConversationSessionCoordinator,
> = {
  /**
   * How to reach Brunch's server. `fetch` returns the host's latest `fetch`,
   * read for each request; when omitted, requests use the global `fetch`.
   */
  readonly connection: Omit<BrunchConnection, "fetch"> & {
    readonly fetch?: () => BrunchFetch;
  };
  /** The document and conversation this session is bound to. */
  readonly binding: BrowserContext["binding"];
  /** The client tools the observed record projects, as the chat adapter takes them. */
  readonly tools: FlueConversationBackendOptions["tools"];
  /** What the editor gives the browser calls this session runs. */
  readonly editor: Pick<
    FlueConversationBackendOptions["browserCalls"],
    "metadataFor" | "prepareInput" | "acceptsRevision"
  > & { readonly execute: ExecuteBrowserCall };
  /**
   * The session's own approval gate: a coordinator it creates and closes, the
   * answers its policy offers for a tool, and the admission its browser calls
   * pass through, built over that coordinator.
   */
  readonly approvals: {
    readonly createCoordinator: () => Coordinator;
    readonly optionsFor: ConversationApprovals["optionsFor"];
    readonly admissionFor: (
      coordinator: Coordinator,
    ) => InBandBrowserCallAdmission;
  };
  /** The host context a send carries, read when the person sends. */
  readonly contextFor?: () => PetrinautSubmissionContext | undefined;
  /** Puts a refused send's text back where the person writes. */
  readonly restoreDraft: (text: string) => void;
  /** A failure to pass on to the host; still called after `end`, for a Stop finishing its course. */
  readonly report: (error: unknown) => void;
};

/** One page's conversation session. */
export type ConversationSession = {
  readonly source: ConversationSource;
  /**
   * The page leaves the session: its browser calls end, its own running
   * reply is stopped (another page's runs on), and its approvals settle as
   * stopped, so none of its actions runs after this.
   */
  readonly end: () => void;
};

/**
 * One page's session of one conversation, for one owner, endpoint, binding
 * and editor: its Flue client, backend, store and source, and an approval
 * coordinator of its own, so neither consent nor work in flight outlives the
 * session. A host that changes any of those ends the session and builds
 * another. A new `fetch` changes none of them: each request goes through the
 * latest one `connection.fetch` returns.
 */
export const createConversationSession = async <
  Coordinator extends ConversationSessionCoordinator,
>({
  connection,
  binding,
  tools,
  editor,
  approvals,
  contextFor,
  restoreDraft,
  report,
}: ConversationSessionOptions<Coordinator>): Promise<ConversationSession> => {
  const { fetch: latestFetch, ...reach } = connection;
  const fetch: BrunchFetch | undefined =
    latestFetch === undefined
      ? undefined
      : (input, init) => latestFetch()(input, init);
  const flueConnection: BrunchConnection = {
    ...reach,
    ...(fetch === undefined ? {} : { fetch }),
  };
  const client = await createBrunchFlueClient(
    flueConnection,
    binding.conversationId,
  );

  const coordinator = approvals.createCoordinator();
  const gate: ConversationApprovals = {
    subscribe: coordinator.subscribe,
    getPendingSnapshot: coordinator.getPendingSnapshot,
    approvalState: coordinator.approvalState,
    refusedByPerson: coordinator.refusedByPerson,
    resolve: coordinator.resolve,
    optionsFor: approvals.optionsFor,
  };
  const backend = createFlueConversationBackend({
    client,
    liveToolStream: brunchLiveToolStream(
      flueConnection,
      binding.conversationId,
    ),
    tools,
    actorKey: connection.actorKey,
    legacyActorHeader: connection.legacyActorHeader,
    fetch,
    binding,
    browserCalls: {
      metadataFor: editor.metadataFor,
      prepareInput: editor.prepareInput,
      acceptsRevision: editor.acceptsRevision,
      admit: approvals.admissionFor(coordinator),
    },
  });
  const runsInBrowser = (toolName: string) =>
    browserToolFacts(toolName).automatic;
  const store = createConversationStore<PetrinautSubmissionContext>({
    backend,
    tools: { runsInBrowser },
    execute: editor.execute,
    restoreDraft,
    report,
    approvals: gate,
  });
  const source = createConversationSource(store, {
    tools: { runsInBrowser },
    approvals: gate,
    ...(contextFor === undefined ? {} : { contextFor }),
  });

  return {
    source,
    end: () => {
      store.dispatch({ type: "pageLeft" });
      store.close();
      backend.close();
      coordinator.close();
    },
  };
};
