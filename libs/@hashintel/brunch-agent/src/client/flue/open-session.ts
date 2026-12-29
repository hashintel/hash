import { browserToolFacts } from "../../contracts/hosts/petrinaut/browser-executed-tools";
import { createSessionStore } from "../session/store";
import { sourceFromStore } from "../session/store-source";
import { brunchLiveToolStream, createBrunchFlueClient } from "./connection";
import { createFlueServerAdapter } from "./server-adapter";

import type { ApprovalGate } from "../session/approval-gate";
import type { ExecuteBrowserCall } from "../session/browser-call-runner";
import type { ThreadSource } from "../thread/view";
import type { InBandBrowserCallAdmission } from "../tools/in-band-browser-call";
import type { FlueConnection, BrunchFetch } from "./connection";
import type { FlueServerAdapterOptions } from "./server-adapter";
import type {
  BrowserContext,
  PetrinautSubmissionContext,
} from "@hashintel/brunch-agent";

/** An approval coordinator as a session owns it: the gate the store shows and answers, and its end. */
export type SessionApprovalCoordinator = Omit<ApprovalGate, "optionsFor"> & {
  /** Settles every approval still waiting as stopped, and refuses new ones. */
  readonly close: () => void;
};

export type OpenSessionOptions<Coordinator extends SessionApprovalCoordinator> =
  {
    /**
     * How to reach Brunch's server. `fetch` returns the host's latest `fetch`,
     * read for each request; when omitted, requests use the global `fetch`.
     */
    readonly connection: Omit<FlueConnection, "fetch"> & {
      readonly fetch?: () => BrunchFetch;
    };
    /** The document and conversation this session is bound to. */
    readonly binding: BrowserContext["binding"];
    /** The client tools the observed record projects, as the chat adapter takes them. */
    readonly tools: FlueServerAdapterOptions["tools"];
    /** What the editor gives the browser calls this session runs. */
    readonly editor: Pick<
      FlueServerAdapterOptions["browserCalls"],
      "metadataFor" | "prepareInput" | "acceptsRevision" | "forgetCall"
    > & { readonly execute: ExecuteBrowserCall };
    /**
     * The session's own approval gate: a coordinator it creates and closes, the
     * answers its policy offers for a tool, and the admission its browser calls
     * pass through, built over that coordinator.
     */
    readonly approvals: {
      readonly createCoordinator: () => Coordinator;
      readonly optionsFor: ApprovalGate["optionsFor"];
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

/** One page's session. */
export type PageSession = {
  readonly source: ThreadSource;
  /**
   * The page leaves the session: its browser calls end, its own running
   * reply is stopped (another page's runs on), and its approvals settle as
   * stopped, so none of its actions runs after this.
   */
  readonly end: () => void;
};

/**
 * One page's session of one conversation, for one owner, endpoint, binding
 * and editor: its Flue client, server adapter, store and source, and an approval
 * coordinator of its own, so neither consent nor work in flight outlives the
 * session. A host that changes any of those ends the session and builds
 * another. A new `fetch` changes none of them: each request goes through the
 * latest one `connection.fetch` returns.
 */
export const openSession = async <
  Coordinator extends SessionApprovalCoordinator,
>({
  connection,
  binding,
  tools,
  editor,
  approvals,
  contextFor,
  restoreDraft,
  report,
}: OpenSessionOptions<Coordinator>): Promise<PageSession> => {
  const { fetch: latestFetch, ...reach } = connection;
  const fetch: BrunchFetch | undefined =
    latestFetch === undefined
      ? undefined
      : (input, init) => latestFetch()(input, init);
  const flueConnection: FlueConnection = {
    ...reach,
    ...(fetch === undefined ? {} : { fetch }),
  };
  const client = await createBrunchFlueClient(
    flueConnection,
    binding.conversationId,
  );

  const coordinator = approvals.createCoordinator();
  const gate: ApprovalGate = {
    subscribe: coordinator.subscribe,
    getPendingSnapshot: coordinator.getPendingSnapshot,
    approvalState: coordinator.approvalState,
    refusedByPerson: coordinator.refusedByPerson,
    resolve: coordinator.resolve,
    optionsFor: approvals.optionsFor,
  };
  const serverAdapter = createFlueServerAdapter({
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
      ...(editor.forgetCall === undefined
        ? {}
        : { forgetCall: editor.forgetCall }),
      admit: approvals.admissionFor(coordinator),
    },
  });
  const runsInBrowser = (toolName: string) =>
    browserToolFacts(toolName).automatic;
  const store = createSessionStore<PetrinautSubmissionContext>({
    serverAdapter,
    tools: { runsInBrowser },
    execute: editor.execute,
    restoreDraft,
    report,
    approvals: gate,
  });
  const source = sourceFromStore(store, {
    tools: { runsInBrowser },
    approvals: gate,
    ...(contextFor === undefined ? {} : { contextFor }),
  });

  return {
    source,
    end: () => {
      store.dispatch({ type: "pageLeft" });
      store.close();
      serverAdapter.close();
      coordinator.close();
    },
  };
};
