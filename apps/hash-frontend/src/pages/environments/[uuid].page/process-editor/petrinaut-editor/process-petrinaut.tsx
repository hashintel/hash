import {
  memo,
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";

import { extractWebIdFromEntityId } from "@blockprotocol/type-system";
import { brunchRoutes } from "@hashintel/brunch-agent";
import {
  BrunchAssistantContext,
  type BrunchBackend,
  type BrunchConversationPointer,
  type BrunchHostSave,
  type BrunchOpenDocument,
  brunchPlugin,
  hashPetrinautHostTools,
  type PetrinautAiAssistant,
  type PetrinautAiAutomaticTool,
  useBrunchAssistant,
  type VersionLoad,
} from "@hashintel/brunch-agent/ui";
import {
  ErrorTrackerContext,
  Petrinaut,
  type PetrinautDocHandle,
} from "@hashintel/petrinaut";
import { createBrowserOptimization } from "@hashintel/petrinaut-core/browser-optimization";
import { PetrinautOptimizationContext } from "@hashintel/petrinaut/react";

import {
  brunchAgentOrigin,
  durableAgentsOrigin,
} from "../../../../../lib/public-env";
import { useAuthInfo } from "../../../../shared/auth-info-context";
import { useBrunchHashGraphReadTools } from "./process-petrinaut/brunch-hash-graph-reads";
import { topBarPlugin } from "./process-petrinaut/top-bar-plugin";

import type { EntityId, UserId } from "@blockprotocol/type-system";

/**
 * Petrinaut's in-browser optimizer, which runs an experiment's Optuna study
 * in a Pyodide worker. Module-level so the page keeps one worker while the
 * editor stays mounted: a new value starts a new worker and loads Pyodide
 * again.
 *
 * Pyodide, Optuna and its dependencies load from `/pyodide/` on this origin,
 * where this package's `build:pyodide` copies the optimizer's Pyodide bundle.
 * The URL is absolute because the worker would resolve a relative one
 * against its own script under `/_next/static/`. The editor never renders on
 * the server, so `window` is there.
 */
const browserOptimization = createBrowserOptimization({
  pyodide: {
    indexURL: `${window.location.origin}/pyodide/`,
  },
});

const editorPlugins = [topBarPlugin];
const editorPluginsWithBrunch = [topBarPlugin, brunchPlugin];

/**
 * The server the page's assistant runs on, which the page calls directly:
 * the durable agents server when this deployment names one, else Brunch's,
 * or `null` when it names neither.
 */
const selectBrunchServer = (): {
  readonly kind: BrunchBackend["kind"];
  readonly origin: string;
} | null =>
  durableAgentsOrigin !== null
    ? { kind: "successor", origin: durableAgentsOrigin }
    : brunchAgentOrigin !== null
      ? { kind: "flue", origin: brunchAgentOrigin }
      : null;

/**
 * Brunch's HASH agent on Brunch's server; on the durable agents server, its
 * base, which the assistant extends.
 */
const brunchChatEndpoint = ({
  kind,
  origin,
}: {
  kind: BrunchBackend["kind"];
  origin: string;
}) =>
  kind === "successor"
    ? origin
    : `${origin}${brunchRoutes.agents}/${brunchRoutes.hashAgent}`;

/** Returns `{ actorKey }` for the signed-in account, on either server. */
const brunchIdentityEndpoint = (origin: string) =>
  `${origin}${brunchRoutes.hashIdentity}`;

/**
 * Carries Brunch's requests with the user's HASH session cookie, from which
 * Brunch learns who they are from hash-api. Module-level, so its identity
 * never changes: a new one would recreate the conversation's client.
 */
const brunchFetch: typeof fetch = (input, init) =>
  fetch(input, { ...init, credentials: "include" });

const brunchVoice = { enabled: false, realtime: false };
const brunchInterviewBudget = {
  enabled: false,
  level: "off",
  setLevel: () => {},
} as const;
const brunchWords = { enabled: false };

const noNetSwitchingError = () => {
  throw new Error(
    "Net switching from inside the Petrinaut editor is not supported; " +
      "the host (process-editor) drives all net loads.",
  );
};

/**
 * The assistant's server and the signed-in account's actor key, from that
 * server, or `null` while it loads, when nobody with a completed signup is
 * signed in, when this deployment has no server for it, when the server
 * declines the session, or when the request failed; only a failure is
 * reported. Requested again whenever the signed-in account changes.
 */
const useBrunchConnection = (): {
  readonly kind: BrunchBackend["kind"];
  readonly origin: string;
  readonly actorKey: string;
} | null => {
  const { authenticatedUser } = useAuthInfo();
  const server = selectBrunchServer();
  const kind = server?.kind ?? null;
  const origin = server?.origin ?? null;
  const accountId = authenticatedUser?.accountSignupComplete
    ? authenticatedUser.accountId
    : null;
  const { captureException } = use(ErrorTrackerContext);
  const [identity, setIdentity] = useState<{
    kind: BrunchBackend["kind"];
    origin: string;
    accountId: UserId;
    actorKey: string;
  } | null>(null);

  useEffect(() => {
    if (kind === null || origin === null || accountId === null) {
      return;
    }
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(brunchIdentityEndpoint(origin), {
          cache: "no-store",
          credentials: "include",
          signal: controller.signal,
        });
        // Brunch declining this session is an answer, not a failure: the
        // page just doesn't offer the assistant.
        if (response.status === 401) {
          return;
        }
        if (!response.ok) {
          throw new Error(
            `The Brunch identity request failed with status ${response.status}`,
          );
        }
        const body = (await response.json()) as { actorKey?: unknown };
        if (typeof body.actorKey !== "string") {
          throw new Error("The Brunch identity response has no actor key");
        }
        const { actorKey } = body;
        setIdentity({ kind, origin, accountId, actorKey });
      } catch (error) {
        if (!controller.signal.aborted) {
          captureException(error, { source: "brunch.identity" });
        }
      }
    })();
    return () => controller.abort();
  }, [kind, origin, accountId, captureException]);

  return identity !== null &&
    identity.kind === kind &&
    identity.origin === origin &&
    identity.accountId === accountId
    ? identity
    : null;
};

/**
 * Brunch's assistant for one saved net, mounted only while it is offered, so
 * the hook never runs without an actor key. Renders nothing: it hands the
 * assistant to its parent, which keeps `<Petrinaut>` mounted whether or not
 * Brunch is offered. Unmounting withdraws it.
 *
 * Memoised, and its props must stay stable: the hook returns a new assistant
 * on every render, so if the parent's update re-rendered this component, each
 * hand-over would schedule the next and never settle.
 */
const BrunchSession = memo(
  ({
    actorKey,
    backend,
    chatEndpoint,
    openDocument,
    conversationPointer,
    shown,
    hostTools,
    hostSave,
    versionLoad,
    onChange,
  }: {
    actorKey: string;
    /**
     * The server the conversation runs on, chosen by the page before the
     * assistant reports it, so anything keyed on the server reads it here.
     */
    backend: BrunchBackend;
    /** Brunch's HASH agent, or the durable agents server's base. */
    chatEndpoint: string;
    openDocument: BrunchOpenDocument;
    /** The open net's conversation with Brunch. */
    conversationPointer: BrunchConversationPointer;
    /** The editor shows Brunch's assistant. */
    shown: boolean;
    /**
     * Reads of the HASH graph, run here as the signed-in user, and the
     * agent's Petrinaut tools, run on the editor.
     */
    hostTools: readonly PetrinautAiAutomaticTool[];
    /** The editor's Save, which the agent runs once the user approves it. */
    hostSave: BrunchHostSave;
    /**
     * Brunch tells its agent about a load once, on the next turn, and the
     * Ledger marks reflections on elements the loaded version lacks.
     */
    versionLoad: VersionLoad | undefined;
    onChange: (assistant: PetrinautAiAssistant | null) => void;
  }) => {
    const { assistant } = useBrunchAssistant({
      actorKey,
      chatEndpoint,
      fetch: brunchFetch,
      selected: shown,
      openDocument,
      conversationPointer,
      voice: brunchVoice,
      interviewBudget: brunchInterviewBudget,
      words: brunchWords,
      hostTools,
      hostSave,
      ...(versionLoad === undefined ? {} : { versionLoad }),
      backend,
    });

    useLayoutEffect(() => {
      onChange(assistant);
      return () => onChange(null);
    }, [assistant, onChange]);

    return null;
  },
);

/**
 * The Petrinaut editor for the open net, with Brunch as its assistant while
 * the user may edit it, saved or a draft, and the account's actor key is
 * known. Rendered inside the editor's `ErrorTrackerContext`, so Brunch's
 * contained failures reach the same reporter as Petrinaut's.
 */
export const ProcessPetrinaut = ({
  handle,
  entityId,
  conversationPointer,
  readTitle,
  hostSave,
  versionLoad,
  readonly,
  setTitle,
  title,
}: {
  handle: PetrinautDocHandle;
  /** The open net's entity id; a draft's is the one its first save creates. */
  entityId: EntityId;
  /**
   * The open net's conversation with Brunch, kept by the editor, or `null`
   * when reading the conversation failed and Brunch is unavailable.
   */
  conversationPointer: BrunchConversationPointer | null;
  /** The editor's current title, read when Brunch's tools need it. */
  readTitle: () => string;
  /** The editor's Save, for the agent: what it would do now, and running it. Stable for the handle. */
  hostSave: BrunchHostSave;
  /** The latest load of another saved version of the open net, while the open net builds on it. */
  versionLoad: VersionLoad | undefined;
  /** The user may not edit or save this net. */
  readonly: boolean;
  setTitle: (title: string) => void;
  title: string;
}) => {
  const brunch = useBrunchConnection();
  const graphReads = useBrunchHashGraphReadTools();
  const hostTools = useMemo(
    () => [...graphReads, ...hashPetrinautHostTools],
    [graphReads],
  );
  const [brunchAssistant, setBrunchAssistant] =
    useState<PetrinautAiAssistant | null>(null);
  // Brunch's panel content marks Brunch as shown while the editor mounts it.
  // A load replaces the handle, and the old content's unmark runs before the
  // new content's mark in the same commit, so Brunch stays shown across it.
  const [brunchShown, setBrunchShown] = useState(false);
  const showBrunch = useCallback(() => {
    setBrunchShown(true);
    return () => setBrunchShown(false);
  }, []);
  const brunchHost = useMemo(
    () => ({ assistant: brunchAssistant, show: showBrunch }),
    [brunchAssistant, showBrunch],
  );

  const editor = useMemo(() => ({ handle, readTitle }), [handle, readTitle]);
  // Brunch edits and saves the net, so it is offered only on nets the user
  // may edit.
  const openDocument = useMemo<BrunchOpenDocument | null>(
    () => (readonly ? null : { documentId: entityId, editor }),
    [entityId, readonly, editor],
  );
  // On the durable agents server, the conversation belongs to the process's
  // web, never the active workspace.
  const brunchKind = brunch?.kind ?? null;
  const brunchBackend = useMemo<BrunchBackend | null>(() => {
    if (brunchKind === null) {
      return null;
    }
    return brunchKind === "successor"
      ? { kind: "successor", web: extractWebIdFromEntityId(entityId) }
      : { kind: "flue" };
  }, [brunchKind, entityId]);

  const brunchAvailable =
    brunch !== null &&
    brunchBackend !== null &&
    openDocument !== null &&
    conversationPointer !== null;

  return (
    <>
      {brunchAvailable && (
        <BrunchSession
          actorKey={brunch.actorKey}
          backend={brunchBackend}
          chatEndpoint={brunchChatEndpoint(brunch)}
          openDocument={openDocument}
          conversationPointer={conversationPointer}
          shown={brunchShown}
          hostTools={hostTools}
          hostSave={hostSave}
          versionLoad={versionLoad}
          onChange={setBrunchAssistant}
        />
      )}
      {/* Brunch's plugin renders its chat from this, inside the editor. */}
      <BrunchAssistantContext value={brunchHost}>
        <PetrinautOptimizationContext value={browserOptimization}>
          {/* The title is the breadcrumbs' final crumb, so the editor's own
              title field stays hidden. */}
          <Petrinaut
            handle={handle}
            createNewNet={noNetSwitchingError}
            existingNets={[]}
            hideNetManagementControls="all"
            loadPetriNet={noNetSwitchingError}
            plugins={brunchAvailable ? editorPluginsWithBrunch : editorPlugins}
            readonly={readonly}
            setTitle={setTitle}
            title={title}
          />
        </PetrinautOptimizationContext>
      </BrunchAssistantContext>
    </>
  );
};
