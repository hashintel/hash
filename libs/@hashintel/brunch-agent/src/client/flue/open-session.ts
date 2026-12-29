import { browserToolFacts } from "../../contracts/hosts/petrinaut/browser-executed-tools";
import { recordedCallsOf } from "../session/server-record";
import { createSessionStore } from "../session/store";
import { sourceFromStore } from "../session/store-source";
import { cardCallStanding, ownCallOf } from "../session/transition";
import { brunchLiveToolStream, createBrunchFlueClient } from "./connection";
import { createFlueServerAdapter } from "./server-adapter";

import type { ApprovalGate } from "../session/approval-gate";
import type { ExecuteBrowserCall } from "../session/browser-call-runner";
import type { CommittedConversation } from "../session/server-record";
import type { HostTurn } from "../session/store";
import type { BrowserToolPolicy, SendOutcome } from "../session/transition";
import type { ThreadSource } from "../thread/view";
import type { InBandBrowserCallAdmission } from "../tools/in-band-browser-call";
import type { FlueConnection, BrunchFetch } from "./connection";
import type {
  FlueServerAdapter,
  FlueServerAdapterOptions,
} from "./server-adapter";
import type {
  BrowserContext,
  PetrinautSubmissionContext,
} from "@hashintel/brunch-agent";

/**
 * How a host sends its turn on a page's session: what the Ledger's comments
 * and an experiment's results go through.
 */
export type HostSend = (turn: HostTurn) => Promise<SendOutcome>;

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
    /**
     * What the host hears of this page's sends, the composer's and its own:
     * each as it is asked for, before it goes out, and each admission.
     * Neither is heard after `end`.
     */
    readonly sends?: {
      readonly onRequested?: (send: { readonly messageId: string }) => void;
      readonly onAdmitted?: (admission: {
        readonly messageId: string;
        readonly submissionId: string;
      }) => void;
    };
    /** A failure to pass on to the host; still called after `end`, for a Stop finishing its course. */
    readonly report: (error: unknown) => void;
  };

type ClaimedCall = Awaited<ReturnType<FlueServerAdapter["claim"]>>;

/** One page's session. */
export type PageSession = {
  readonly source: ThreadSource;
  /**
   * The conversation as recorded, from the same observation the source
   * shows: no live tool input, every message and tool part as the server
   * holds it, for host readers such as the Ledger and replay. It closes when
   * the session ends.
   */
  readonly committed: CommittedConversation;
  /**
   * Sends a host's turn through the session's own sender, as the composer's
   * sends go. See `SessionStore.sendFromHost`.
   */
  readonly send: HostSend;
  /**
   * The tool calls the record holds in submissions this page started, which
   * only this page may claim: a card that runs its call itself, such as the
   * draft, claims it only while its id is here. The set keeps its object
   * until it changes.
   */
  readonly ownCalls: {
    readonly subscribe: (listener: () => void) => () => void;
    readonly getSnapshot: () => ReadonlySet<string>;
  };
  /**
   * Claims an issued call a card runs itself; see `ownCalls`. The claim ends
   * with the session, with a Stop of the call's turn, or when the record
   * shows the call over without this claim's result. It then rejects, or its
   * `submit` does even if the server accepted the result, and nothing more is
   * posted. Its `signal` aborts as it ends, for the caller to check across
   * its own work. The caller releases a claim it was given, however that went.
   */
  readonly claim: (
    call: Omit<Parameters<FlueServerAdapter["claim"]>[0], "signal">,
  ) => Promise<
    Pick<ClaimedCall, "submit" | "fail" | "release"> & {
      readonly signal: AbortSignal;
    }
  >;
  /**
   * The page leaves the session: its browser calls and claims end, its own running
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
  sends,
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
  const toolPolicy: BrowserToolPolicy = {
    runsInBrowser: (toolName) => browserToolFacts(toolName).automatic,
    releasesDocumentLane: (toolName) =>
      browserToolFacts(toolName).releasesDocumentLane,
  };
  let ended = false;
  const store = createSessionStore<PetrinautSubmissionContext>({
    serverAdapter,
    tools: toolPolicy,
    execute: editor.execute,
    restoreDraft,
    report,
    approvals: gate,
    onStep: (event) => {
      if (event.type === "sendRequested") {
        sends?.onRequested?.({ messageId: event.messageId });
      } else if (event.type === "sendAdmitted") {
        sends?.onAdmitted?.({
          messageId: event.messageId,
          submissionId: event.submissionId,
        });
      }
    },
  });
  const source = sourceFromStore(store, {
    tools: toolPolicy,
    approvals: gate,
    ...(contextFor === undefined ? {} : { contextFor }),
  });

  let ownCallsFrom: {
    readonly record: unknown;
    readonly startedHere: ReadonlySet<string>;
    readonly calls: ReadonlySet<string>;
  } = { record: undefined, startedHere: new Set(), calls: new Set() };
  const ownCalls = () => {
    const { observation, submissionsStartedHere } = store.getState();
    if (
      observation.record !== ownCallsFrom.record ||
      submissionsStartedHere !== ownCallsFrom.startedHere
    ) {
      const calls = new Set(
        recordedCallsOf(observation.record).flatMap((call) =>
          call.submissionId !== undefined &&
          submissionsStartedHere.has(call.submissionId)
            ? [call.toolCallId]
            : [],
        ),
      );
      const previous = ownCallsFrom.calls;
      ownCallsFrom = {
        record: observation.record,
        startedHere: submissionsStartedHere,
        calls:
          calls.size === previous.size &&
          [...calls].every((toolCallId) => previous.has(toolCallId))
            ? previous
            : calls,
      };
    }
    return ownCallsFrom.calls;
  };

  const leaving = new AbortController();
  const claim: PageSession["claim"] = async (call) => {
    const endedError = () =>
      new Error("The call ended before its result was delivered.");
    const own = ownCallOf(store.getState(), call.toolCallId);
    if (
      leaving.signal.aborted ||
      own === undefined ||
      cardCallStanding(store.getState(), own) !== "open"
    ) {
      throw endedError();
    }
    const callEnded = new AbortController();
    const signal = AbortSignal.any([leaving.signal, callEnded.signal]);
    let submitting = false;
    const unfollow = store.subscribe(() => {
      const standing = cardCallStanding(store.getState(), own);
      if (standing === "open") return;
      unfollow();
      // The record can show this claim's own result before the server's
      // answer to it arrives; the call is then delivered, not cut short.
      if (standing === "ended" || !submitting) callEnded.abort(endedError());
    });
    let issued: ClaimedCall;
    try {
      issued = await serverAdapter.claim({ ...call, signal });
    } catch (error) {
      unfollow();
      throw error;
    }
    const release = () => {
      unfollow();
      issued.release();
    };
    if (signal.aborted) {
      release();
      throw signal.reason;
    }
    return {
      signal,
      submit: async (output) => {
        signal.throwIfAborted();
        submitting = true;
        await issued.submit(output);
        // An aborted submit can still fulfil.
        signal.throwIfAborted();
      },
      fail: issued.fail,
      release,
    };
  };

  return {
    source,
    committed: serverAdapter.committed,
    ownCalls: { subscribe: store.subscribe, getSnapshot: ownCalls },
    claim,
    send: (turn) => store.sendFromHost(turn, contextFor),
    end: () => {
      if (ended) return;
      leaving.abort(
        new Error("The session ended before the call's result was delivered."),
      );
      store.dispatch({ type: "pageLeft" });
      ended = true;
      store.close();
      serverAdapter.close();
      coordinator.close();
    },
  };
};
