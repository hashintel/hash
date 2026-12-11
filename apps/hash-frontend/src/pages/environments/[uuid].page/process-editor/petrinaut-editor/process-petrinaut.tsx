import { use, useEffect, useMemo, useState } from "react";

import { brunchRoutes } from "@hashintel/brunch-agent";
import {
  type BrunchConversationPointer,
  type BrunchHostSave,
  type BrunchOpenDocument,
  brunchPlugin,
  BrunchProvider,
  type BrunchProviderSession,
  hashPetrinautHostTools,
  type VersionLoad,
} from "@hashintel/brunch-agent/ui";
import {
  ErrorTrackerContext,
  Petrinaut,
  type PetrinautDocHandle,
} from "@hashintel/petrinaut";
import { createBrowserOptimization } from "@hashintel/petrinaut-core/browser-optimization";
import { PetrinautOptimizationContext } from "@hashintel/petrinaut/react";

import { brunchAgentOrigin } from "../../../../../lib/public-env";
import { useAuthInfo } from "../../../../shared/auth-info-context";
import { createHashDraftReadingsRequest } from "./process-petrinaut/brunch-hash-draft-readings";
import { useBrunchHashEntityLookup } from "./process-petrinaut/brunch-hash-entity-lookup";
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

/** Brunch's HASH agent, which the page calls directly. */
const brunchChatEndpoint = (origin: string) =>
  `${origin}${brunchRoutes.agents}/${brunchRoutes.hashAgent}`;

/** Returns `{ actorKey }` for the signed-in account. */
const brunchIdentityEndpoint = (origin: string) =>
  `${origin}${brunchRoutes.hashIdentity}`;

/**
 * Carries Brunch's requests with the user's HASH session cookie, from which
 * Brunch learns who they are from hash-api.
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
 * Brunch's origin and the signed-in account's actor key, from Brunch, or
 * `null` while it loads, when nobody with a completed signup is signed in,
 * when this deployment has no Brunch, when Brunch declines the session, or
 * when the request failed; only a failure is reported. Requested again
 * whenever the signed-in account changes.
 */
const useBrunchConnection = (): {
  readonly origin: string;
  readonly actorKey: string;
} | null => {
  const { authenticatedUser } = useAuthInfo();
  const origin = brunchAgentOrigin;
  const accountId = authenticatedUser?.accountSignupComplete
    ? authenticatedUser.accountId
    : null;
  const { captureException } = use(ErrorTrackerContext);
  const [identity, setIdentity] = useState<{
    origin: string;
    accountId: UserId;
    actorKey: string;
  } | null>(null);

  useEffect(() => {
    if (origin === null || accountId === null) {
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
        setIdentity({ origin, accountId, actorKey });
      } catch (error) {
        if (!controller.signal.aborted) {
          captureException(error, { source: "brunch.identity" });
        }
      }
    })();
    return () => controller.abort();
  }, [origin, accountId, captureException]);

  return identity !== null &&
    identity.origin === origin &&
    identity.accountId === accountId
    ? identity
    : null;
};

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
  const lookupEntities = useBrunchHashEntityLookup();
  // One request per connection: a new signed-in account, or a new origin,
  // gets a new one, so nothing asked for one account answers another.
  const requestDraftReadings = useMemo(
    () =>
      brunch === null ? null : createHashDraftReadingsRequest(brunch.origin),
    [brunch],
  );
  const hostTools = useMemo(
    () => [...graphReads, ...hashPetrinautHostTools],
    [graphReads],
  );
  const editor = useMemo(() => ({ handle, readTitle }), [handle, readTitle]);
  // Brunch edits and saves the net, so it is offered only on nets the user
  // may edit.
  const openDocument = useMemo<BrunchOpenDocument | null>(
    () => (readonly ? null : { documentId: entityId, editor }),
    [entityId, readonly, editor],
  );

  // Each field keeps its identity while the open net and the account do. A
  // load replaces the handle but keeps the net's document, so Brunch stays
  // shown, and connected, across it.
  const brunchSession: BrunchProviderSession | null =
    brunch === null || openDocument === null || conversationPointer === null
      ? null
      : {
          actorKey: brunch.actorKey,
          chatEndpoint: brunchChatEndpoint(brunch.origin),
          fetch: brunchFetch,
          openDocument,
          conversationPointer,
          voice: brunchVoice,
          interviewBudget: brunchInterviewBudget,
          words: brunchWords,
          hostTools,
          hostSave,
          ...(versionLoad === undefined ? {} : { versionLoad }),
          ...(lookupEntities === null ? {} : { lookupEntities }),
          ...(requestDraftReadings === null ? {} : { requestDraftReadings }),
        };

  return (
    <BrunchProvider session={brunchSession}>
      <PetrinautOptimizationContext value={browserOptimization}>
        {/* The title is the breadcrumbs' final crumb, so the editor's own
            title field stays hidden. */}
        <Petrinaut
          handle={handle}
          createNewNet={noNetSwitchingError}
          existingNets={[]}
          hideNetManagementControls="all"
          loadPetriNet={noNetSwitchingError}
          plugins={
            brunchSession === null ? editorPlugins : editorPluginsWithBrunch
          }
          readonly={readonly}
          setTitle={setTitle}
          title={title}
        />
      </PetrinautOptimizationContext>
    </BrunchProvider>
  );
};
