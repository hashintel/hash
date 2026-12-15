// @vitest-environment jsdom

/**
 * The process route with its real host, editor and Petrinaut composition:
 * `ProcessRoutePage` -> `ProcessEditor` -> the dynamically imported
 * `PetrinautEditor` -> `ProcessPetrinaut`, and the real persistence and
 * revision hooks. Only external edges are replaced: the Next router, Apollo's
 * network (the graph answers with real serialized subgraphs, which the real
 * SDK deserializes), Petrinaut's heavyweight editor (a stand-in that reads
 * the real top-bar context, as the top-bar plugin does), Brunch's networking,
 * Sentry and the design system's modal.
 */

import { act, cleanup, render, waitFor } from "@testing-library/react";
import { StrictMode, use, useLayoutEffect } from "react";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { brunchTools, hashPetrinautTools } from "@hashintel/brunch-agent";
import { canonicalizePetrinautIds } from "@hashintel/petrinaut-core";

import { exampleTileBySlug } from "../../environments.page/example-tiles-data";
import ProcessRoutePage from "../[uuid].page";

import type {
  QueryEntitySubgraphQuery,
  QueryEntitySubgraphQueryVariables,
  UpdateEntityMutationVariables,
} from "../../../graphql/api-types.gen";
import type * as HashqlClientModule from "../../../lib/hashql-client";
import type { TopBarState } from "./process-editor/petrinaut-editor/top-bar-context";
import type * as AgentConversationModule from "./process-editor/petrinaut-editor/use-agent-conversation";
import type { PetriNetRevision } from "./process-editor/use-process-save-and-load/use-petri-net-revisions";
import type * as ApolloClient from "@apollo/client";
import type { EntityId } from "@blockprotocol/type-system";
import type * as BrunchUi from "@hashintel/brunch-agent/ui";
import type { AlertModal } from "@hashintel/design-system";
import type {
  ErrorTracker,
  PetrinautDocHandle,
  PetrinautProps,
  SDCPN,
} from "@hashintel/petrinaut";
import type * as PetrinautCore from "@hashintel/petrinaut-core";
import type { ComponentProps, ComponentType, ReactNode } from "react";

type AlertProps = ComponentProps<typeof AlertModal>;
type BrunchInput = Parameters<typeof BrunchUi.useBrunchAssistant>[0];

/** A net in the fake graph, with its revisions oldest first. */
type GraphNet = {
  entityId: EntityId;
  editable: boolean;
  revisions: PetriNetRevision[];
};

/** What the Petrinaut stand-in last committed. */
type EditorView = {
  handle: PetrinautDocHandle;
  plugins: PetrinautProps["plugins"];
  readonly: boolean;
  title: PetrinautProps["title"];
  topBar: TopBarState;
  captureException: ErrorTracker["captureException"];
};

const titleUrl = "https://hash.ai/@h/types/property-type/title/";
const definitionUrl =
  "https://hash.ai/@h/types/property-type/definition-object/";
const agentConversationTypeId =
  "https://hash.ai/@h/types/entity-type/agent-conversation/v/1";
const conversationIdUrl =
  "https://hash.ai/@h/types/property-type/conversation-id/";
const focusTypeId =
  "https://hash.ai/@h/types/entity-type/has-agent-conversation-focus/v/1";

/**
 * The graph behind Apollo: answers queries from its nets as of when they
 * were (re)fetched, as Apollo's cache does, and applies writes, which a test
 * can hold or fail.
 */
const graph = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const store = {
    nets: new Map<string, GraphNet>(),
    /** The nets query has not answered yet. */
    listPending: false,
    /** The nets query fails with this error instead of answering. */
    listError: undefined as Error | undefined,
    cache: new Map<string, unknown>(),
    version: 0,
    nextTime: 1,
    /** Gates the next writes wait on before applying. */
    writeGates: [] as Promise<void>[],
    writeFailures: [] as Error[],
    /** Failures the next refetches reject with. */
    refetchFailures: [] as Error[],
    /**
     * Entities the user can't see, whose uuids a create is refused as for
     * any net that exists.
     */
    hiddenEntityIds: new Set<string>(),
    /** Edit permission the next written net has afterwards. */
    editableAfterWrite: null as boolean | null,
    /**
     * The test runs the real conversation hook over `conversations`, rather
     * than a stand-in with none open.
     */
    realConversations: false,
    conversations: [] as {
      entityId: EntityId;
      properties: Record<string, string>;
      createdById: string;
      createdAt: string;
    }[],
    /** The conversations' links to the entities they focus on. */
    conversationLinks: [] as {
      leftEntityId: EntityId;
      rightEntityId: EntityId;
    }[],
    writes: [] as {
      kind: "create" | "update";
      entityId: EntityId;
      title: string;
      definition: unknown;
    }[],
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getVersion: () => store.version,
    notify: () => {
      store.version += 1;
      for (const listener of listeners) {
        listener();
      }
    },
  };
  return store;
});

const router = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  type RouterState = {
    isReady: boolean;
    asPath: string;
    query: Record<string, string>;
  };
  const state = {
    current: { isReady: false, asPath: "", query: {} } as RouterState,
  };
  const go = (url: string) => {
    const [path = "", search = ""] = url.split("?");
    const uuid = path.replace("/environments/", "");
    state.current = {
      isReady: true,
      asPath: url,
      query: { uuid, ...Object.fromEntries(new URLSearchParams(search)) },
    };
    for (const listener of listeners) {
      listener();
    }
  };
  /**
   * The URL a destination names. A structured one is resolved as Next does:
   * `uuid` fills the `[uuid]` segment and the rest becomes the query.
   */
  const href = (
    destination:
      | string
      | { pathname: string; query: Record<string, string> & { uuid: string } },
  ) => {
    if (typeof destination === "string") {
      return destination;
    }
    const {
      pathname,
      query: { uuid, ...query },
    } = destination;
    const search = new URLSearchParams(query).toString();
    return `${pathname.replace("[uuid]", uuid)}${search ? `?${search}` : ""}`;
  };
  /** Next applies a navigation after the call returns. */
  const navigate = (destination: Parameters<typeof href>[0]) => {
    queueMicrotask(() => go(href(destination)));
    return Promise.resolve(true);
  };
  type Handler = (...args: unknown[]) => void;
  const handlers = new Map<string, Set<Handler>>();
  return {
    state,
    go,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    push: vi.fn(navigate),
    replace: vi.fn(navigate),
    /** Route events, which a test emits as Next would. */
    events: {
      on: (event: string, handler: Handler) => {
        handlers.set(event, (handlers.get(event) ?? new Set()).add(handler));
      },
      off: (event: string, handler: Handler) => {
        handlers.get(event)?.delete(handler);
      },
      emit: (event: string, ...args: unknown[]) => {
        for (const handler of handlers.get(event) ?? []) {
          handler(...args);
        }
      },
    },
  };
});

const observed = vi.hoisted(() => ({
  editor: null as EditorView | null,
  /** Each distinct handle Petrinaut committed, in order. */
  handles: [] as PetrinautDocHandle[],
  /** The input of Brunch's mounted session, or `null` when none is. */
  brunch: null as BrunchInput | null,
  /** How many times a Brunch session has mounted. */
  brunchMounts: 0,
  alert: null as AlertProps | null,
}));

const sentry = vi.hoisted(() => ({ captureException: vi.fn() }));
const brunchPluginMarker = vi.hoisted(() => ({ id: "brunch" }));
const brunchHostContext = await vi.hoisted(async () => {
  const { createContext } = await import("react");
  return createContext<BrunchUi.BrunchAssistantHost | null>(null);
});

vi.mock("next/router", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useRouter: () => {
      const state = useSyncExternalStore(
        router.subscribe,
        () => router.state.current,
      );
      return {
        ...state,
        push: router.push,
        replace: router.replace,
        events: router.events,
      };
    },
  };
});

/** Loads the module the host asks for, as `next/dynamic` does on the client. */
vi.mock("next/dynamic", async () => {
  const { createElement, lazy, Suspense } = await import("react");
  return {
    default: <Props extends object>(
      loader: () => Promise<ComponentType<Props>>,
      options?: { loading?: () => ReactNode },
    ) => {
      const Loaded = lazy(async () => ({ default: await loader() }));
      return (props: Props) =>
        createElement(
          Suspense,
          { fallback: options?.loading?.() ?? null },
          createElement(Loaded, props),
        );
    },
  };
});

vi.mock("../../../shared/layout", () => ({
  getLayoutWithSidebar: (page: ReactNode) => page,
}));

vi.mock("../../../lib/public-env", () => ({
  brunchAgentOrigin: "https://brunch.test",
}));

vi.mock("../../../lib/hashql-client", async (importOriginal) => {
  const actual = await importOriginal<typeof HashqlClientModule>();
  const { Value } = await import("@local/hashql");

  const opaque = <const Name extends string, T>(name: Name, value: T) =>
    new Value.Opaque<Name, T>(name, value);
  const none = () => opaque("::core::option::None", null);
  const makeUuid = (uuid: string) => opaque("::core::uuid::Uuid", uuid);
  const makeEntityUuid = (uuid: string) =>
    opaque("::graph::types::knowledge::entity::EntityUuid", makeUuid(uuid));
  const makeActorUuid = (uuid: string) =>
    opaque(
      "::graph::types::principal::actor::ActorEntityUuid",
      makeEntityUuid(uuid),
    );
  const makeTimestamp = (ms: bigint) =>
    opaque("::graph::temporal::Timestamp", ms);
  const makeInterval = (startMs: bigint) =>
    opaque("::graph::temporal::Interval", {
      start: opaque(
        "::graph::temporal::InclusiveTemporalBound",
        makeTimestamp(startMs),
      ),
      end: opaque("::graph::temporal::UnboundedTemporalBound", null),
    });

  const actorUuid = "00000000-0000-4000-8000-000000000099";
  const editionUuid = "00000000-0000-4000-8000-000000000098";

  const toHashqlEdition = (
    entityWebId: string,
    entityUuid: string,
    revision: PetriNetRevision,
  ) => {
    const decisionTimeMs = BigInt(Date.parse(revision.decisionTime));
    return opaque("::graph::types::knowledge::entity::Entity", {
      encodings: opaque("::graph::types::knowledge::entity::EntityEncodings", {
        vectors: null,
      }),
      link_data: none(),
      metadata: opaque("::graph::types::knowledge::entity::EntityMetadata", {
        archived: false,
        confidence: none(),
        entity_type_ids: new Value.List([
          opaque("::graph::types::ontology::VersionedUrl", {
            base_url: opaque(
              "::graph::types::ontology::BaseUrl",
              opaque(
                "::core::url::Url",
                "https://hash.ai/@h/types/entity-type/petri-net/",
              ),
            ),
            version: opaque("::graph::ontology::OntologyTypeVersion", "1"),
          }),
        ]),
        properties: opaque(
          "::graph::types::knowledge::entity::PropertyObjectMetadata",
          new Value.Dict([["value", {}]]),
        ),
        provenance: opaque(
          "::graph::types::knowledge::entity::EntityProvenance",
          {
            created_at_decision_time: opaque(
              "::graph::temporal::DecisionTime",
              makeTimestamp(decisionTimeMs),
            ),
            created_at_transaction_time: opaque(
              "::graph::temporal::TransactionTime",
              makeTimestamp(decisionTimeMs),
            ),
            created_by_id: makeActorUuid(actorUuid),
            deletion: none(),
            edition: opaque(
              "::graph::types::knowledge::entity::EntityEditionProvenance",
              {
                archived_by_id: none(),
                created_by_id: makeActorUuid(actorUuid),
                created_from_draft_id: none(),
                provided: opaque(
                  "::graph::types::knowledge::entity::ProvidedEntityEditionProvenance",
                  {
                    actor_type: opaque(
                      "::graph::types::principal::actor::UserActorType",
                      { user: null },
                    ),
                    origin: opaque(
                      "::graph::types::provenance::OriginProvenance",
                      {
                        api_key_public_id: none(),
                        device_id: none(),
                        environment: none(),
                        id: none(),
                        semantic_version: none(),
                        session_id: none(),
                        type: opaque(
                          "::graph::types::provenance::WebAppOriginType",
                          { web_app: null },
                        ),
                        user_agent: none(),
                        version: none(),
                      },
                    ),
                    sources: new Value.List([]),
                  },
                ),
              },
            ),
            first_non_draft_created_at_decision_time: none(),
            first_non_draft_created_at_transaction_time: none(),
          },
        ),
        read_only: false,
        record_id: opaque("::graph::types::knowledge::entity::RecordId", {
          edition_id: opaque(
            "::graph::types::knowledge::entity::EntityEditionId",
            makeUuid(editionUuid),
          ),
          entity_id: opaque("::graph::types::knowledge::entity::EntityId", {
            web_id: opaque(
              "::graph::types::principal::actor_group::web::WebId",
              opaque(
                "::graph::types::principal::actor_group::ActorGroupEntityUuid",
                makeUuid(entityWebId),
              ),
            ),
            entity_uuid: makeEntityUuid(entityUuid),
            draft_id: none(),
          }),
        }),
        temporal_versioning: opaque(
          "::graph::types::knowledge::entity::TemporalMetadata",
          {
            decision_time: opaque(
              "::graph::temporal::DecisionTime",
              makeInterval(decisionTimeMs),
            ),
            transaction_time: opaque(
              "::graph::temporal::TransactionTime",
              makeInterval(decisionTimeMs),
            ),
          },
        ),
      }),
      properties: {
        [titleUrl]: revision.title,
        [definitionUrl]: JSON.parse(JSON.stringify(revision.definition)),
      },
    });
  };

  return {
    ...actual,
    runFrontendHashql: vi.fn(
      (_program: unknown, inputs: { webId?: string; entityUuid?: string }) => {
        const entityId = `${inputs.webId ?? ""}~${inputs.entityUuid ?? ""}`;
        const revisions = graph.nets.get(entityId)?.revisions ?? [];
        return Promise.resolve({
          value: new Value.List(
            revisions.map((revision) =>
              toHashqlEdition(
                inputs.webId ?? "",
                inputs.entityUuid ?? "",
                revision,
              ),
            ),
          ),
          advisories: [],
        });
      },
    ),
  };
});

vi.mock("../../shared/auth-info-context", () => ({
  useAuthInfo: () => ({
    authenticatedUser: {
      accountId: "alice-account",
      accountSignupComplete: true,
      // The web the tests' nets and drafts are in is an org Alice belongs to.
      memberOf: [{ org: { webId: "00000000-0000-4000-8000-000000000001" } }],
    },
  }),
}));

/** The active workspace, which a test can switch. */
const workspace = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const store = {
    webId: "00000000-0000-4000-8000-000000000001",
    switchTo: (webId: string) => {
      store.webId = webId;
      for (const listener of listeners) {
        listener();
      }
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return store;
});

vi.mock("../../shared/workspace-context", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useActiveWorkspace: () => ({
      activeWorkspaceWebId: useSyncExternalStore(
        workspace.subscribe,
        () => workspace.webId,
      ),
    }),
  };
});

vi.mock("@sentry/nextjs", () => sentry);

vi.mock("@hashintel/design-system", () => ({
  AlertModal: (props: AlertProps) => {
    useLayoutEffect(() => {
      observed.alert = props;
    });
    useLayoutEffect(
      () => () => {
        observed.alert = null;
      },
      [],
    );
    return null;
  },
}));

/**
 * Petrinaut's real document core, and a stand-in for its editor that commits
 * what it was given and what its top-bar items would read.
 */
vi.mock("@hashintel/petrinaut", async () => {
  const core = await vi.importActual<typeof PetrinautCore>(
    "@hashintel/petrinaut-core",
  );
  const { createContext } = await import("react");
  const { TopBarContext } =
    await import("./process-editor/petrinaut-editor/top-bar-context");
  const ErrorTrackerContext = createContext<ErrorTracker>({
    captureException: () => {},
  });
  const Petrinaut = ({ handle, plugins, readonly, title }: PetrinautProps) => {
    const topBar = use(TopBarContext);
    const { captureException } = use(ErrorTrackerContext);
    // Brunch is the only assistant, so the editor shows it while listed.
    const show = use(brunchHostContext)?.show;
    const brunchListed = plugins?.includes(brunchPluginMarker as never);
    useLayoutEffect(
      () => (brunchListed ? show?.(handle.id) : undefined),
      [brunchListed, show, handle.id],
    );
    useLayoutEffect(() => {
      if (!topBar) {
        throw new Error("Petrinaut rendered outside the top-bar context");
      }
      if (observed.handles.at(-1) !== handle) {
        observed.handles.push(handle);
      }
      observed.editor = {
        handle,
        plugins,
        readonly: readonly ?? false,
        title,
        topBar,
        captureException,
      };
    });
    return null;
  };
  return {
    createJsonDocHandle: core.createJsonDocHandle,
    isSDCPNEqual: core.isSDCPNEqual,
    normalizeSDCPN: core.normalizeSDCPN,
    ErrorTrackerContext,
    Petrinaut,
  };
});

/** Petrinaut renders the top bar's items; its stand-in reads their context. */
vi.mock(
  "./process-editor/petrinaut-editor/process-petrinaut/top-bar-plugin",
  () => ({ topBarPlugin: { id: "top-bar" } }),
);

vi.hoisted(() => {
  window.matchMedia = (media) => ({
    media,
    matches: false,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent: () => true,
  });
});

// The conversation's entities have their own tests; most tests here give
// Brunch none open.
vi.mock(
  "./process-editor/petrinaut-editor/use-agent-conversation",
  async (importOriginal) => {
    const actual = await importOriginal<typeof AgentConversationModule>();
    const conversation = {
      conversationPointer: {
        conversationId: null,
        start: () => {},
        replace: () => {},
      },
      subjectSaved: () => {},
    };
    const useStandIn = () => conversation;
    return {
      ...actual,
      useAgentConversation: (
        input: Parameters<typeof actual.useAgentConversation>[0],
      ) => {
        const useConversation = graph.realConversations
          ? actual.useAgentConversation
          : useStandIn;
        return useConversation(input);
      },
    };
  },
);

vi.mock("@hashintel/brunch-agent/ui", async (importOriginal) => ({
  createHashPetrinautSaveTool: (await importOriginal<typeof BrunchUi>())
    .createHashPetrinautSaveTool,
  BrunchAssistantContext: brunchHostContext,
  brunchPlugin: brunchPluginMarker,
  // Stand-ins named for HASH's real Petrinaut tools; Brunch runs them.
  hashPetrinautHostTools: Object.keys(
    (await import("@hashintel/brunch-agent")).hashPetrinautTools,
  ).map((toolName) => ({ toolName })),
  useBrunchAssistant: (input: BrunchInput) => {
    useLayoutEffect(() => {
      observed.brunch = input;
    });
    useLayoutEffect(() => {
      observed.brunchMounts += 1;
      return () => {
        observed.brunch = null;
      };
    }, []);
    return { assistant: null, openAIVoiceConfig: null };
  },
}));

/** Apollo's hooks over the fake graph; documents and SDK stay real. */
vi.mock("@apollo/client", async (importOriginal) => {
  const original = await importOriginal<typeof ApolloClient>();
  const { useCallback, useEffect, useState, useSyncExternalStore } =
    await import("react");

  const queryKey = ({
    request: { filter },
  }: QueryEntitySubgraphQueryVariables): string => {
    if (JSON.stringify(filter).includes(agentConversationTypeId)) {
      return `conversations:${JSON.stringify(filter)}`;
    }
    if ("all" in filter) {
      const uuidFilter = JSON.stringify(filter.all[0]);
      const net = [...graph.nets.values()].find(({ entityId }) =>
        uuidFilter.includes(entityId.split("~")[1] ?? "~"),
      );
      return `history:${net?.entityId ?? "none"}`;
    }
    return "nets";
  };

  const vertex = (entityId: EntityId, revision: PetriNetRevision) => ({
    kind: "entity",
    inner: {
      metadata: {
        recordId: { entityId, editionId: revision.decisionTime },
        entityTypeIds: ["https://hash.ai/@h/types/entity-type/petri-net/v/1"],
        temporalVersioning: {
          decisionTime: {
            start: { kind: "inclusive", limit: revision.decisionTime },
            end: { kind: "unbounded" },
          },
          transactionTime: {
            start: { kind: "inclusive", limit: revision.decisionTime },
            end: { kind: "unbounded" },
          },
        },
      },
      properties: {
        [titleUrl]: revision.title,
        [definitionUrl]: revision.definition,
      },
    },
  });

  /** The graph's answer to a conversations read, applying its filter. */
  const conversationsAnswer = (filter: string): QueryEntitySubgraphQuery => {
    type Equal = { equal: [{ path: string[] }, { parameter: unknown }] };
    const { all } = JSON.parse(filter) as { all: Equal[] };
    const isLinkClause = ({ equal: [{ path }] }: Equal) =>
      path[0] === "outgoingLinks";
    const clauses = all.filter((clause) => !isLinkClause(clause));
    // As the graph does, these hold of one and the same link.
    const linkClauses = all.filter(isLinkClause);
    const linkValue = (
      link: (typeof graph.conversationLinks)[number],
      path: string[],
    ) => {
      const [, root, key] = path;
      if (root === "type") {
        return focusTypeId;
      }
      if (root === "archived") {
        return false;
      }
      if (root === "rightEntity" && key === "webId") {
        return link.rightEntityId.split("~")[0];
      }
      if (root === "rightEntity" && key === "uuid") {
        return link.rightEntityId.split("~")[1];
      }
      throw new Error(`The fake graph can't filter on ${path.join(".")}`);
    };
    const linked = (entityId: EntityId) =>
      linkClauses.length === 0 ||
      graph.conversationLinks.some(
        (link) =>
          link.leftEntityId === entityId &&
          linkClauses.every(
            ({ equal: [{ path }, { parameter }] }) =>
              linkValue(link, path) === parameter,
          ),
      );
    const matching = graph.conversations.filter(
      (conversation) =>
        linked(conversation.entityId) &&
        clauses.every(({ equal: [{ path }, { parameter }] }) => {
          const [root, key = ""] = path;
          const value =
            root === "webId"
              ? conversation.entityId.split("~")[0]
              : root === "type"
                ? agentConversationTypeId
                : root === "properties"
                  ? conversation.properties[key]
                  : root === "createdById"
                    ? conversation.createdById
                    : root === "archived"
                      ? false
                      : undefined;
          return value === parameter;
        }),
    );
    const timeInterval = (createdAt: string) => ({
      start: { kind: "inclusive", limit: createdAt },
      end: { kind: "unbounded" },
    });
    return JSON.parse(
      JSON.stringify({
        queryEntitySubgraph: {
          subgraph: {
            roots: matching.map(({ entityId, createdAt }) => ({
              baseId: entityId,
              revisionId: createdAt,
            })),
            vertices: Object.fromEntries(
              matching.map(
                ({ entityId, properties, createdById, createdAt }) => [
                  entityId,
                  {
                    [createdAt]: {
                      kind: "entity",
                      inner: {
                        metadata: {
                          recordId: { entityId, editionId: createdAt },
                          entityTypeIds: [agentConversationTypeId],
                          provenance: {
                            createdById,
                            createdAtDecisionTime: createdAt,
                          },
                          temporalVersioning: {
                            decisionTime: timeInterval(createdAt),
                            transactionTime: timeInterval(createdAt),
                          },
                        },
                        properties,
                      },
                    },
                  },
                ],
              ),
            ),
            edges: {},
            temporalAxes: {},
          },
        },
      }),
    ) as QueryEntitySubgraphQuery;
  };

  /** The server's answer to a query, as serialized JSON. */
  const answer = (key: string): QueryEntitySubgraphQuery => {
    if (key.startsWith("conversations:")) {
      return conversationsAnswer(key.slice("conversations:".length));
    }
    const entries: [EntityId, PetriNetRevision][] =
      key === "nets"
        ? [...graph.nets.values()].flatMap(({ entityId, revisions }) => {
            const latest = revisions.at(-1);
            return latest ? [[entityId, latest] as const] : [];
          })
        : (graph.nets
            .get(key.replace("history:", ""))
            ?.revisions.map((revision) => [
              graph.nets.get(key.replace("history:", ""))!.entityId,
              revision,
            ]) ?? []);
    const vertices: Record<string, Record<string, unknown>> = {};
    for (const [entityId, revision] of entries) {
      vertices[entityId] = {
        ...vertices[entityId],
        [revision.decisionTime]: vertex(entityId, revision),
      };
    }
    return JSON.parse(
      JSON.stringify({
        queryEntitySubgraph: {
          subgraph: {
            roots: entries.map(([entityId, { decisionTime }]) => ({
              baseId: entityId,
              revisionId: decisionTime,
            })),
            vertices,
            edges: {},
            temporalAxes: {},
          },
          entityPermissions: Object.fromEntries(
            [...graph.nets.values()].map(({ entityId, editable }) => [
              entityId,
              { update: editable },
            ]),
          ),
        },
      }),
    ) as QueryEntitySubgraphQuery;
  };

  const read = (key: string): QueryEntitySubgraphQuery | undefined => {
    if (!graph.cache.has(key)) {
      if (key === "nets" && (graph.listPending || graph.listError)) {
        return undefined;
      }
      graph.cache.set(key, answer(key));
    }
    return graph.cache.get(key) as QueryEntitySubgraphQuery;
  };

  const useQuery = (
    _query: unknown,
    {
      skip,
      variables,
      fetchPolicy,
    }: {
      skip?: boolean;
      variables: QueryEntitySubgraphQueryVariables;
      fetchPolicy?: string;
    },
  ) => {
    const version = useSyncExternalStore(graph.subscribe, graph.getVersion);
    const key = skip ? null : queryKey(variables);
    const data = key === null ? undefined : read(key);
    const error = key === "nets" ? graph.listError : undefined;
    // As Apollo's `cache-and-network` does: what the cache holds is given at
    // once, and the query is loading until the graph answers it afresh.
    const asksGraph = fetchPolicy === "cache-and-network";
    const [answeredKey, setAnsweredKey] = useState<string | null>(null);
    useEffect(() => {
      if (!asksGraph || key === null || answeredKey === key) {
        return;
      }
      if (key === "nets" && (graph.listPending || graph.listError)) {
        return;
      }
      queueMicrotask(() => {
        graph.cache.set(key, answer(key));
        setAnsweredKey(key);
        graph.notify();
      });
    }, [answeredKey, asksGraph, key, version]);
    const refetch = useCallback(() => {
      const refetched = key ?? queryKey(variables);
      const refetchFailure = graph.refetchFailures.shift();
      if (refetchFailure) {
        return Promise.reject(refetchFailure);
      }
      const fresh = answer(refetched);
      graph.cache.set(refetched, fresh);
      graph.notify();
      return Promise.resolve({ data: fresh });
      // Stable while the key is, as Apollo's is.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key]);
    return {
      data,
      error,
      loading:
        key !== null &&
        !error &&
        (data === undefined || (asksGraph && answeredKey !== key)),
      refetch,
    };
  };

  /** The client Brunch's graph reads use; these tests make no reads. */
  const apolloClient = {
    query: () => Promise.reject(new Error("Unexpected graph read")),
  };
  const useApolloClient = () => apolloClient;

  const write = async (
    kind: "create" | "update",
    entityId: EntityId,
    title: string,
    definition: unknown,
  ) => {
    graph.writes.push({ kind, entityId, title, definition });
    await graph.writeGates.shift();
    const failure = graph.writeFailures.shift();
    if (failure) {
      throw failure;
    }
    // As the graph does: a uuid taken already is refused, with the same
    // error as any other failure to store the entity.
    if (
      kind === "create" &&
      (graph.nets.has(entityId) || graph.hiddenEntityIds.has(entityId))
    ) {
      throw new Error("Could not store entity");
    }
    const net = graph.nets.get(entityId) ?? {
      entityId,
      editable: true,
      revisions: [],
    };
    net.revisions.push({
      decisionTime: `2026-10-24T01:${String(graph.nextTime++).padStart(2, "0")}:00.000Z`,
      title,
      definition: definition as SDCPN,
    });
    net.editable = graph.editableAfterWrite ?? net.editable;
    graph.editableAfterWrite = null;
    graph.nets.set(entityId, net);
  };

  const useMutation = (mutation: {
    definitions: readonly { name?: { value: string } }[];
  }) => {
    const name = mutation.definitions[0]?.name?.value;
    if (name === "updateEntity") {
      return [
        async ({
          variables: { entityUpdate },
        }: {
          variables: UpdateEntityMutationVariables;
        }) => {
          const value = (url: string) =>
            (
              entityUpdate.propertyPatches.find(
                (patch) => patch.op === "replace" && patch.path[0] === url,
              ) as { property: { value: unknown } } | undefined
            )?.property.value;
          await write(
            "update",
            entityUpdate.entityId,
            value(titleUrl) as string,
            value(definitionUrl),
          );
          return { data: { updateEntity: {} } };
        },
      ];
    }
    if (name === "createEntity") {
      return [
        async ({
          variables: {
            properties,
            webId: createdIn,
            entityUuid,
            entityTypeIds,
            linkData,
          },
        }: {
          variables: {
            properties: { value: Record<string, { value: unknown }> };
            webId?: string;
            entityUuid?: string;
            entityTypeIds?: string[];
            linkData?: { leftEntityId: EntityId; rightEntityId: EntityId };
          };
        }) => {
          if (entityTypeIds?.includes(focusTypeId) && linkData) {
            // As the graph does: a link needs both its entities to exist.
            if (
              !graph.conversations.some(
                ({ entityId }) => entityId === linkData.leftEntityId,
              ) ||
              !graph.nets.has(linkData.rightEntityId)
            ) {
              throw new Error("The link's entities don't exist");
            }
            graph.conversationLinks.push(linkData);
            return { data: { createEntity: {} } };
          }
          if (entityTypeIds?.includes(agentConversationTypeId)) {
            const conversationEntityId =
              `${createdIn}~${entityUuid ?? `conversation-${graph.conversations.length + 1}`}` as EntityId;
            graph.conversations.push({
              entityId: conversationEntityId,
              properties: Object.fromEntries(
                Object.entries(properties.value).map(([url, { value }]) => [
                  url,
                  value as string,
                ]),
              ),
              createdById: "alice-account",
              createdAt: `2026-10-25T00:00:${String(graph.conversations.length).padStart(2, "0")}.000Z`,
            });
            return {
              data: {
                createEntity: {
                  metadata: {
                    recordId: {
                      entityId: conversationEntityId,
                      editionId: "edition",
                    },
                    entityTypeIds,
                  },
                  properties: {},
                },
              },
            };
          }
          // As the graph does: the caller names the new entity and its web.
          if (!createdIn || !entityUuid) {
            throw new Error("The create named no web or uuid for its entity");
          }
          const entityId = `${createdIn}~${entityUuid}` as EntityId;
          await write(
            "create",
            entityId,
            properties.value[titleUrl]?.value as string,
            properties.value[definitionUrl]?.value,
          );
          return {
            data: {
              createEntity: vertex(
                entityId,
                graph.nets.get(entityId)!.revisions.at(-1)!,
              ).inner,
            },
          };
        },
      ];
    }
    return [() => Promise.reject(new Error(`Unexpected mutation ${name}`))];
  };

  return { ...original, useQuery, useMutation, useApolloClient };
});

const webId = "00000000-0000-4000-8000-000000000001";
const uuidA = "00000000-0000-4000-8000-00000000000a";
const uuidB = "00000000-0000-4000-8000-00000000000b";
const uuidCreated = "00000000-0000-4000-8000-00000000000c";
const netAId = `${webId}~${uuidA}` as EntityId;
const netBId = `${webId}~${uuidB}` as EntityId;
const createdId = `${webId}~${uuidCreated}` as EntityId;
/** A draft's URL names the net its first save creates, and that net's web. */
const draftUrl = `/environments/${uuidCreated}?draftWeb=${webId}`;
const firstSaved = "2026-10-24T00:00:00.000Z";

/** A net whose place has a legacy (non-UUID) id, which a load converts. */
const definition = (name: string): SDCPN => ({
  places: [
    {
      id: `place-${name}`,
      name,
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
  ],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
});

const graphNet = (
  entityId: EntityId,
  name: string,
  editable = true,
): GraphNet => ({
  entityId,
  editable,
  revisions: [
    { decisionTime: firstSaved, title: name, definition: definition(name) },
  ],
});

const deferred = () => {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
};

/** Holds the next graph write until the returned call. */
const holdNextWrite = () => {
  const gate = deferred();
  graph.writeGates.push(gate.promise);
  return gate.resolve;
};

// Initialize the real save tool's UI module graph outside the editor's mount wait.
beforeAll(async () => {
  await import("@hashintel/brunch-agent/ui");
});

beforeEach(() => {
  graph.nets = new Map([
    [netAId, graphNet(netAId, "A")],
    [netBId, graphNet(netBId, "B")],
  ]);
  graph.listPending = false;
  graph.listError = undefined;
  graph.cache.clear();
  graph.nextTime = 1;
  graph.writeGates.length = 0;
  graph.writeFailures.length = 0;
  graph.refetchFailures.length = 0;
  graph.hiddenEntityIds.clear();
  graph.editableAfterWrite = null;
  graph.realConversations = false;
  graph.conversations.length = 0;
  graph.conversationLinks.length = 0;
  graph.writes.length = 0;
  workspace.webId = webId;
  router.state.current = { isReady: false, asPath: "", query: {} };
  router.push.mockClear();
  router.replace.mockClear();
  observed.editor = null;
  observed.handles.length = 0;
  observed.brunch = null;
  observed.brunchMounts = 0;
  observed.alert = null;
  sentry.captureException.mockClear();
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(() =>
      Promise.resolve(Response.json({ actorKey: "hash:alice-account" })),
    ),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const editor = (): EditorView => {
  if (!observed.editor) {
    throw new Error("Petrinaut has not rendered");
  }
  return observed.editor;
};
const topBar = () => editor().topBar;
const url = () => router.state.current.asPath;

/** Lets pending saves, navigations and their renders finish. */
const settle = () =>
  act(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  });

const navigate = async (to: string) => {
  act(() => router.go(to));
  await settle();
};

/** Renders the route at `at` and waits for the editor to show its net. */
const renderRoute = async (at: string | null) => {
  if (at !== null) {
    router.go(at);
  }
  const rendered = render(
    <StrictMode>
      <ProcessRoutePage />
    </StrictMode>,
  );
  if (at !== null) {
    await waitFor(() => expect(observed.editor).not.toBeNull());
    await settle();
  }
  return rendered;
};

const pressSave = () => act(() => topBar().onSave());

const leaveIsBlocked = () => {
  const leave = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(leave);
  return leave.defaultPrevented;
};

const editTitle = (title: string) => act(() => topBar().onTitleChange(title));

const renamePlace = (name: string) =>
  act(() =>
    editor().handle.change((draft) => {
      draft.places[0]!.name = name;
    }),
  );

test("each deliberate load opens a fresh handle; rerenders, history, permission and save completion keep it", async () => {
  graph.listPending = true;
  await renderRoute(null);
  await settle();
  expect(observed.editor).toBeNull();

  // The URL names a net before the nets query has answered.
  await navigate(`/environments/${uuidA}`);
  expect(observed.editor).toBeNull();

  graph.listPending = false;
  act(() => graph.notify());
  await waitFor(() => expect(observed.editor).not.toBeNull());
  await settle();
  const first = editor().handle;
  expect(first.doc()).toEqual(canonicalizePetrinautIds(definition("A")));
  expect(topBar()).toMatchObject({
    title: "A",
    readonly: false,
    isDirty: false,
    saveLabel: "Saved",
    loadedRevisionTime: firstSaved,
    revisions: [{ decisionTime: firstSaved, title: "A" }],
  });
  expect(observed.brunch?.openDocument).toMatchObject({
    documentId: netAId,
    editor: { handle: first },
  });
  expect(observed.brunch?.hostTools?.map(({ toolName }) => toolName)).toEqual([
    brunchTools.hashQueryEntities,
    brunchTools.hashQueryEntityTypes,
    brunchTools.hashQueryWebs,
    ...Object.keys(hashPetrinautTools),
  ]);
  expect(observed.brunch?.hostSave).toBeDefined();

  // The route rerendering with the same URL is not a load.
  await navigate(`/environments/${uuidA}`);
  expect(editor().handle).toBe(first);

  // Saving refreshes the history, which is not a load either.
  editTitle("A2");
  pressSave();
  await settle();
  expect(topBar().revisions.map(({ title }) => title)).toEqual(["A2", "A"]);
  expect(topBar()).toMatchObject({ isDirty: false, saveLabel: "Saved" });
  expect(editor().handle).toBe(first);
  expect(observed.handles).toEqual([first]);

  // Picking the revision the editor already shows is a deliberate load.
  const [latest] = topBar().revisions;
  act(() => topBar().onLoadRevision(latest!));
  await settle();
  const second = editor().handle;
  expect(second).not.toBe(first);
  expect(second.doc()).toEqual(first.doc());
  expect(observed.brunch?.openDocument?.editor?.handle).toBe(second);

  // A save after which the user may no longer edit makes the net readonly
  // and withdraws Brunch, in the same editor.
  graph.editableAfterWrite = false;
  editTitle("A3");
  pressSave();
  await settle();
  expect(editor()).toMatchObject({ readonly: true, handle: second });
  expect(topBar()).toMatchObject({ readonly: true, isDirty: false });
  expect(observed.brunch).toBeNull();
  expect(editor().plugins).not.toContain(brunchPluginMarker);
  expect(observed.handles).toEqual([first, second]);
});

test("Create turns the draft into the saved net in the same editor, under its URL, with its history and Brunch", async () => {
  await renderRoute(draftUrl);
  const draft = editor().handle;
  expect(topBar()).toMatchObject({ saveLabel: "Save", isDirty: true });
  // The draft has Brunch already, under the id its first save creates.
  const offered = observed.brunch?.openDocument;
  expect(offered).toMatchObject({
    documentId: createdId,
    editor: { handle: draft },
  });
  const mounts = observed.brunchMounts;
  editTitle("New net");

  pressSave();
  await settle();

  expect(graph.writes).toEqual([
    {
      kind: "create",
      entityId: createdId,
      title: "New net",
      definition: draft.doc(),
    },
  ]);
  expect(router.replace).toHaveBeenCalledExactlyOnceWith(
    `/environments/${uuidCreated}`,
  );
  expect(url()).toBe(`/environments/${uuidCreated}`);
  expect(editor().handle).toBe(draft);
  expect(observed.handles).toEqual([draft]);
  expect(topBar()).toMatchObject({ saveLabel: "Saved", isDirty: false });
  expect(topBar().revisions).toHaveLength(1);
  expect(topBar().loadedRevisionTime).toBe(topBar().revisions[0]?.decisionTime);
  // Create changed nothing Brunch's session is built from: the same open
  // document, in the session that was already mounted.
  expect(observed.brunch?.openDocument).toBe(offered);
  expect(observed.brunchMounts).toBe(mounts);
  expect(leaveIsBlocked()).toBe(false);
});

test("unsaved edits guard the tab and the switch; declining keeps them, discarding loads the other net", async () => {
  await renderRoute(`/environments/${uuidA}`);
  const handleA = editor().handle;
  expect(leaveIsBlocked()).toBe(false);

  renamePlace("edited");
  await settle();
  expect(topBar().isDirty).toBe(true);
  expect(leaveIsBlocked()).toBe(true);

  await navigate(`/environments/${uuidB}`);
  expect(observed.alert).not.toBeNull();
  act(() => observed.alert?.close());
  await settle();

  expect(observed.alert).toBeNull();
  expect(url()).toBe(`/environments/${uuidA}`);
  expect(editor().handle).toBe(handleA);
  expect(handleA.doc()?.places[0]?.name).toBe("edited");
  expect(topBar().isDirty).toBe(true);
  expect(leaveIsBlocked()).toBe(true);

  await navigate(`/environments/${uuidB}`);
  act(() => observed.alert?.callback?.());
  await settle();

  expect(editor().handle).not.toBe(handleA);
  expect(editor().handle.doc()).toEqual(
    canonicalizePetrinautIds(definition("B")),
  );
  expect(topBar()).toMatchObject({ title: "B", isDirty: false });
  expect(observed.brunch?.openDocument?.documentId).toBe(netBId);
  expect(leaveIsBlocked()).toBe(false);
});

test("Save persists the net as pressed, returns its history, and keeps edits made meanwhile unsaved", async () => {
  await renderRoute(`/environments/${uuidA}`);
  const handle = editor().handle;
  renamePlace("submitted");
  editTitle("A submitted");
  const submitted = structuredClone(handle.doc());

  const release = holdNextWrite();
  pressSave();
  await settle();
  expect(topBar().persistPending).toBe(true);
  expect(graph.writes).toEqual([
    {
      kind: "update",
      entityId: netAId,
      title: "A submitted",
      definition: submitted,
    },
  ]);
  // The legacy id goes out converted.
  expect(submitted?.places[0]?.id).not.toBe("place-A");

  renamePlace("later");
  editTitle("A later");
  act(() => release());
  await settle();

  const saved = graph.nets.get(netAId)?.revisions.at(-1);
  expect(saved).toMatchObject({ title: "A submitted", definition: submitted });
  expect(topBar()).toMatchObject({
    persistPending: false,
    loadedRevisionTime: saved?.decisionTime,
    isDirty: true,
    saveLabel: "Save",
    title: "A later",
  });
  expect(topBar().revisions).toEqual([
    { decisionTime: saved?.decisionTime, title: "A submitted" },
    { decisionTime: firstSaved, title: "A" },
  ]);
  expect(editor().handle).toBe(handle);
  expect(leaveIsBlocked()).toBe(true);

  // Undoing the later edits returns to exactly what was saved.
  renamePlace("submitted");
  editTitle("A submitted");
  await settle();
  expect(topBar().isDirty).toBe(false);
  expect(leaveIsBlocked()).toBe(false);
});

test("a Create finishing after another net loads leaves that net, its URL, history and Brunch", async () => {
  await renderRoute(draftUrl);
  const release = holdNextWrite();
  pressSave();
  await settle();

  await navigate(`/environments/${uuidB}`);
  act(() => observed.alert?.callback?.());
  await settle();
  const handleB = editor().handle;
  expect(topBar()).toMatchObject({ title: "B", persistPending: false });

  act(() => release());
  await settle();

  expect(graph.nets.has(createdId)).toBe(true);
  expect(router.replace).not.toHaveBeenCalled();
  expect(url()).toBe(`/environments/${uuidB}`);
  expect(editor().handle).toBe(handleB);
  expect(topBar()).toMatchObject({
    title: "B",
    saveLabel: "Saved",
    loadedRevisionTime: firstSaved,
    revisions: [{ decisionTime: firstSaved, title: "B" }],
  });
  expect(observed.brunch?.openDocument?.documentId).toBe(netBId);

  // B's own saves still go to B and refresh B's history.
  editTitle("B2");
  pressSave();
  await settle();
  expect(graph.writes.map(({ entityId }) => entityId)).toEqual([
    createdId,
    netBId,
  ]);
  expect(topBar().revisions.map(({ title }) => title)).toEqual(["B2", "B"]);
  expect(url()).toBe(`/environments/${uuidB}`);
});

test("an update finishing after another net loads leaves that net's selection, permission and editor", async () => {
  await renderRoute(`/environments/${uuidA}`);
  editTitle("A2");
  graph.editableAfterWrite = false;
  const release = holdNextWrite();
  pressSave();
  await settle();

  await navigate(`/environments/${uuidB}`);
  act(() => observed.alert?.callback?.());
  await settle();
  const handleB = editor().handle;

  act(() => release());
  await settle();

  expect(graph.nets.get(netAId)?.revisions).toHaveLength(2);
  expect(editor()).toMatchObject({ handle: handleB, readonly: false });
  expect(topBar()).toMatchObject({
    title: "B",
    isDirty: false,
    loadedRevisionTime: firstSaved,
    revisions: [{ decisionTime: firstSaved, title: "B" }],
  });
  expect(observed.brunch?.openDocument?.documentId).toBe(netBId);
  expect(router.replace).not.toHaveBeenCalled();

  editTitle("B2");
  pressSave();
  await settle();
  expect(graph.writes.map(({ entityId }) => entityId)).toEqual([
    netAId,
    netBId,
  ]);
  expect(topBar().revisions.map(({ title }) => title)).toEqual(["B2", "B"]);
});

test("a pending save takes no second press, and a failed save settles and can be retried", async () => {
  await renderRoute(`/environments/${uuidA}`);
  editTitle("A2");

  graph.writeFailures.push(new Error("graph unavailable"));
  const release = holdNextWrite();
  pressSave();
  await settle();
  // Pressed again once the pending state has rendered.
  expect(topBar().persistPending).toBe(true);
  pressSave();
  await settle();
  expect(graph.writes).toHaveLength(1);

  act(() => release());
  await settle();

  expect(topBar()).toMatchObject({
    persistPending: false,
    isDirty: true,
    saveLabel: "Save",
    loadedRevisionTime: firstSaved,
    revisions: [{ decisionTime: firstSaved, title: "A" }],
  });
  expect(url()).toBe(`/environments/${uuidA}`);
  expect(leaveIsBlocked()).toBe(true);

  pressSave();
  await settle();

  expect(graph.writes).toHaveLength(2);
  expect(topBar()).toMatchObject({ persistPending: false, isDirty: false });
  expect(topBar().revisions.map(({ title }) => title)).toEqual(["A2", "A"]);
  expect(leaveIsBlocked()).toBe(false);
});

test("Save called twice before the editor rerenders writes once, for Create and for an update", async () => {
  await renderRoute(draftUrl);
  const draftBar = topBar();

  act(() => {
    draftBar.onSave();
    draftBar.onSave();
  });
  await settle();

  expect(graph.writes.map(({ kind }) => kind)).toEqual(["create"]);
  expect(router.replace).toHaveBeenCalledExactlyOnceWith(
    `/environments/${uuidCreated}`,
  );
  expect(topBar()).toMatchObject({ saveLabel: "Saved", isDirty: false });

  editTitle("Created 2");
  const savedBar = topBar();
  act(() => {
    savedBar.onSave();
    savedBar.onSave();
  });
  await settle();

  expect(graph.writes.map(({ kind }) => kind)).toEqual(["create", "update"]);
  expect(topBar()).toMatchObject({ persistPending: false, isDirty: false });
});

test("Save submits the title as it is when called, even one changed in the same tick", async () => {
  await renderRoute(`/environments/${uuidA}`);
  const bar = topBar();

  act(() => {
    bar.onTitleChange("A renamed");
    bar.onSave();
  });
  await settle();

  expect(graph.writes).toMatchObject([
    { kind: "update", entityId: netAId, title: "A renamed" },
  ]);
  expect(topBar()).toMatchObject({ title: "A renamed", isDirty: false });
});

test("a Save kept from before Create, called after Create resolves, saves to the created net", async () => {
  await renderRoute(draftUrl);
  const draftBar = topBar();
  const release = holdNextWrite();
  act(() => draftBar.onSave());
  await settle();
  act(() => release());
  await settle();
  expect(topBar()).toMatchObject({ saveLabel: "Saved", isDirty: false });

  act(() => {
    draftBar.onTitleChange("Created renamed");
    draftBar.onSave();
  });
  await settle();

  expect(graph.writes).toMatchObject([
    { kind: "create", entityId: createdId },
    { kind: "update", entityId: createdId, title: "Created renamed" },
  ]);
  expect(router.replace).toHaveBeenCalledExactlyOnceWith(
    `/environments/${uuidCreated}`,
  );
  expect(url()).toBe(`/environments/${uuidCreated}`);
  expect(topBar()).toMatchObject({
    title: "Created renamed",
    saveLabel: "Saved",
    isDirty: false,
  });
});

test("a title change or Save kept from an earlier load does nothing once another net loads", async () => {
  await renderRoute(`/environments/${uuidA}`);
  editTitle("A2");
  const barA = topBar();

  await navigate(`/environments/${uuidB}`);
  act(() => observed.alert?.callback?.());
  await settle();
  const handleB = editor().handle;

  act(() => {
    barA.onTitleChange("A3");
    barA.onSave();
  });
  await settle();

  expect(graph.writes).toEqual([]);
  expect(editor().handle).toBe(handleB);
  expect(topBar()).toMatchObject({
    title: "B",
    persistPending: false,
    isDirty: false,
  });

  // B's own saves still go to B.
  editTitle("B2");
  pressSave();
  await settle();
  expect(graph.writes.map(({ entityId }) => entityId)).toEqual([netBId]);
  expect(editor()).toMatchObject({ handle: handleB, readonly: false });
  expect(url()).toBe(`/environments/${uuidB}`);
});

test("a save pending for an earlier load neither blocks the next load's save nor ends its pending state", async () => {
  await renderRoute(`/environments/${uuidA}`);
  editTitle("A2");
  const releaseA = holdNextWrite();
  pressSave();
  await settle();

  await navigate(`/environments/${uuidB}`);
  act(() => observed.alert?.callback?.());
  await settle();
  editTitle("B2");
  const releaseB = holdNextWrite();
  pressSave();
  await settle();
  expect(graph.writes.map(({ entityId }) => entityId)).toEqual([
    netAId,
    netBId,
  ]);

  act(() => releaseA());
  await settle();
  expect(topBar().persistPending).toBe(true);
  pressSave();
  await settle();
  expect(graph.writes).toHaveLength(2);

  act(() => releaseB());
  await settle();
  expect(topBar()).toMatchObject({
    persistPending: false,
    isDirty: false,
    title: "B2",
  });
  expect(topBar().revisions.map(({ title }) => title)).toEqual(["B2", "B"]);
});

test("a Create whose move to the net's URL Next cancels leaves the editor following the URL", async () => {
  await renderRoute(draftUrl);
  // Next resolves a cancelled navigation with `false`, leaving the URL.
  router.replace.mockImplementationOnce(() => Promise.resolve(false));

  pressSave();
  await settle();

  expect(url()).toBe(draftUrl);
  expect(topBar()).toMatchObject({ saveLabel: "Saved", isDirty: false });

  await navigate(`/environments/${uuidA}`);
  expect(topBar()).toMatchObject({ title: "A", saveLabel: "Saved" });
});

test("a failed Create stays on the draft, and its retry creates the net and moves the URL", async () => {
  await renderRoute(draftUrl);
  const draft = editor().handle;
  graph.writeFailures.push(new Error("graph unavailable"));

  pressSave();
  await settle();

  expect(router.replace).not.toHaveBeenCalled();
  expect(url()).toBe(draftUrl);
  expect(topBar()).toMatchObject({
    persistPending: false,
    saveLabel: "Save",
    isDirty: true,
  });

  pressSave();
  await settle();

  expect(url()).toBe(`/environments/${uuidCreated}`);
  expect(editor().handle).toBe(draft);
  expect(topBar()).toMatchObject({ saveLabel: "Saved", isDirty: false });
});

test("starting a draft gives it an id in the active workspace, carried in its URL and kept by its first save", async () => {
  await renderRoute("/environments/draft");

  const [, uuid, web] =
    /^\/environments\/([0-9a-f-]{36})\?draftWeb=(.+)$/u.exec(url()) ?? [];
  expect(uuid).toBeDefined();
  expect(web).toBe(webId);
  expect(topBar()).toMatchObject({ saveLabel: "Save" });

  pressSave();
  await settle();

  expect(graph.writes).toEqual([
    expect.objectContaining({ kind: "create", entityId: `${webId}~${uuid}` }),
  ]);
  expect(url()).toBe(`/environments/${uuid}`);
});

test("a draft's URL opens the saved net once a net exists under its id", async () => {
  graph.nets.set(createdId, graphNet(createdId, "Saved elsewhere"));

  await renderRoute(draftUrl);

  expect(topBar()).toMatchObject({
    title: "Saved elsewhere",
    saveLabel: "Saved",
  });
  // Saving it updates that net; nothing is created a second time.
  pressSave();
  await settle();
  expect(graph.writes.map(({ kind }) => kind)).toEqual(["update"]);
});

test("a draft's or saved net's URL is resolved against the graph's nets, not a list cached before the net was saved", async () => {
  // An earlier visit leaves the nets list cached.
  await renderRoute(`/environments/${uuidA}`);
  cleanup();
  observed.editor = null;
  // Another tab then saves the draft.
  graph.nets.set(createdId, graphNet(createdId, "Saved elsewhere"));

  await renderRoute(draftUrl);
  expect(topBar()).toMatchObject({
    title: "Saved elsewhere",
    saveLabel: "Saved",
  });
  pressSave();
  await settle();
  expect(graph.writes.map(({ kind }) => kind)).toEqual(["update"]);
  cleanup();
  observed.editor = null;

  // A saved net the cached list lacks opens too.
  const uuidLater = "00000000-0000-4000-8000-00000000000d";
  const laterId = `${webId}~${uuidLater}` as EntityId;
  graph.nets.set(laterId, graphNet(laterId, "Later"));

  await renderRoute(`/environments/${uuidLater}`);
  expect(topBar()).toMatchObject({ title: "Later", saveLabel: "Saved" });
});
const openDraft = () => {
  const [, uuid, web, query] =
    /^\/environments\/([0-9a-f-]{36})\?draftWeb=([^&]+)(.*)$/u.exec(url()) ??
    [];
  return uuid && web ? { uuid, web, query } : null;
};

test("starting a draft waits for a navigation already under way, including one a newer navigation cancels", async () => {
  // The page mounts before the router is ready, so the start isn't due yet.
  await renderRoute(null);
  // The user leaves for another net; then the start becomes due.
  router.events.emit("routeChangeStart", `/environments/${uuidB}`);
  act(() => router.go("/environments/draft"));
  await settle();
  expect(router.replace).not.toHaveBeenCalled();

  // They change their mind: Next reports the first navigation cancelled
  // before the second one starts.
  act(() => {
    router.events.emit("routeChangeError", { cancelled: true });
  });
  await settle();
  expect(router.replace).not.toHaveBeenCalled();
  act(() => {
    router.events.emit("routeChangeStart", `/environments/${uuidA}`);
  });
  await settle();

  act(() => {
    router.go(`/environments/${uuidA}`);
    router.events.emit("routeChangeComplete", `/environments/${uuidA}`);
  });
  await settle();
  expect(router.replace).not.toHaveBeenCalled();
  expect(topBar()).toMatchObject({ title: "A" });
});

test("starting a draft goes ahead once a hash change ends the navigation it cancelled", async () => {
  await renderRoute(null);
  router.events.emit("routeChangeStart", "/environments/draft");
  act(() => router.go("/environments/draft"));
  await settle();
  expect(router.replace).not.toHaveBeenCalled();

  // A link to a hash on this page cancels the navigation under way, and Next
  // reports only the hash change after it.
  act(() => {
    router.events.emit("routeChangeError", { cancelled: true });
    router.events.emit("hashChangeStart", "/environments/draft#top");
    router.events.emit("hashChangeComplete", "/environments/draft#top");
  });
  await settle();
  expect(router.replace).toHaveBeenCalledOnce();
  expect(openDraft()).toMatchObject({ web: webId });
});

test("starting a draft keeps an example we have and drops any other value", async () => {
  await renderRoute("/environments/draft?example=sir-model");
  expect(router.replace).toHaveBeenLastCalledWith({
    pathname: "/environments/[uuid]",
    query: { uuid: openDraft()?.uuid, draftWeb: webId, example: "sir-model" },
  });
  expect(openDraft()?.query).toBe("&example=sir-model");
  expect(topBar().title).toBe(exampleTileBySlug.get("sir-model")?.title);
  cleanup();
  observed.editor = null;

  await renderRoute(
    `/environments/draft?example=${encodeURIComponent("//evil.test/x")}`,
  );
  expect(openDraft()).toMatchObject({ web: webId, query: "" });
  expect(topBar()).toMatchObject({ title: "Environment", saveLabel: "Save" });
});

test("a draft's URL with an example we don't have opens a blank draft", async () => {
  await renderRoute(`${draftUrl}&example=unknown`);
  expect(url()).toBe(`${draftUrl}&example=unknown`);
  expect(topBar()).toMatchObject({ title: "Environment", saveLabel: "Save" });
});

test("a draft's URL naming a web the user can't create in, or a malformed uuid, opens a fresh draft in the active workspace instead", async () => {
  const otherWeb = "00000000-0000-4000-8000-0000000000ff";
  await renderRoute(
    `/environments/${uuidCreated}?draftWeb=${otherWeb}&example=sir-model`,
  );
  const replacing = openDraft();
  expect(replacing).toMatchObject({
    web: webId,
    query: "&example=sir-model",
  });
  expect(replacing?.uuid).not.toBe(uuidCreated);
  pressSave();
  await settle();
  expect(graph.writes).toEqual([
    expect.objectContaining({
      kind: "create",
      entityId: `${webId}~${replacing?.uuid}`,
    }),
  ]);
  cleanup();
  observed.editor = null;

  await renderRoute(`/environments/not-a-uuid?draftWeb=${webId}`);
  expect(openDraft()).toMatchObject({ web: webId, query: "" });
  expect(topBar()).toMatchObject({ saveLabel: "Save" });
});

test("a draft's URL naming a web the user can't create in opens the net they can see under its uuid", async () => {
  const otherWeb = "00000000-0000-4000-8000-0000000000ff";
  const elsewhereId = `${otherWeb}~${uuidCreated}` as EntityId;
  graph.nets.set(elsewhereId, graphNet(elsewhereId, "Shared with Alice"));

  await renderRoute(`/environments/${uuidCreated}?draftWeb=${otherWeb}`);

  expect(router.replace).not.toHaveBeenCalled();
  expect(topBar()).toMatchObject({ title: "Shared with Alice" });
  pressSave();
  await settle();
  expect(graph.writes.filter(({ kind }) => kind === "create")).toEqual([]);
});

test("when loading the persisted nets list fails, a draft URL is neither redirected to a new draft nor opened blank", async () => {
  const otherWeb = "00000000-0000-4000-8000-0000000000ff";
  graph.listError = new Error("Graph unavailable");

  await renderRoute(null);
  await navigate(`/environments/${uuidCreated}?draftWeb=${otherWeb}`);
  expect(router.replace).not.toHaveBeenCalled();
  expect(observed.editor).toBeNull();
  cleanup();

  await renderRoute(null);
  await navigate(draftUrl);
  expect(router.replace).not.toHaveBeenCalled();
  expect(observed.editor).toBeNull();
});

test("a Create refused because another tab created the net moves this tab to that net, keeping its edits unsaved for an update", async () => {
  await renderRoute(draftUrl);
  const draft = editor().handle;
  editTitle("Mine");
  const mine = structuredClone(draft.doc());
  // Another tab of the same draft creates its net first.
  graph.nets.set(createdId, graphNet(createdId, "Other tab"));

  pressSave();
  await settle();

  expect(graph.writes.map(({ kind }) => kind)).toEqual(["create"]);
  expect(url()).toBe(`/environments/${uuidCreated}`);
  expect(editor().handle).toBe(draft);
  expect(draft.doc()).toEqual(mine);
  expect(topBar()).toMatchObject({
    title: "Mine",
    saveLabel: "Save",
    isDirty: true,
    persistPending: false,
    loadedRevisionTime: firstSaved,
    revisions: [{ decisionTime: firstSaved, title: "Other tab" }],
  });
  expect(observed.brunch?.openDocument?.documentId).toBe(createdId);
  expect(leaveIsBlocked()).toBe(true);

  pressSave();
  await settle();

  expect(graph.writes.slice(1)).toEqual([
    { kind: "update", entityId: createdId, title: "Mine", definition: mine },
  ]);
  expect(topBar()).toMatchObject({ saveLabel: "Saved", isDirty: false });
  expect(topBar().revisions.map(({ title }) => title)).toEqual([
    "Mine",
    "Other tab",
  ]);
});

test("a Create confirmed before its follow-up read failed is retried as an update", async () => {
  await renderRoute(draftUrl);
  const draft = editor().handle;
  graph.refetchFailures.push(new Error("network down"));

  pressSave();
  await settle();

  expect(graph.nets.has(createdId)).toBe(true);
  expect(url()).toBe(draftUrl);
  expect(topBar()).toMatchObject({ saveLabel: "Save", isDirty: true });

  pressSave();
  await settle();

  expect(
    graph.writes.map(({ kind, entityId }) => ({ kind, entityId })),
  ).toEqual([
    { kind: "create", entityId: createdId },
    { kind: "update", entityId: createdId },
  ]);
  expect(url()).toBe(`/environments/${uuidCreated}`);
  expect(editor().handle).toBe(draft);
  expect(topBar()).toMatchObject({ saveLabel: "Saved", isDirty: false });
});

test("contained failures reach Sentry as thrown, tagged with the net and permission the host loaded", async () => {
  graph.nets.set(netBId, graphNet(netBId, "B", false));
  await renderRoute(`/environments/${uuidB}`);

  // A net the user may not edit is readonly and gets no Brunch.
  expect(editor().readonly).toBe(true);
  expect(observed.brunch).toBeNull();
  expect(editor().plugins).not.toContain(brunchPluginMarker);

  const readonlyFailure = new Error("plugin failed");
  act(() =>
    editor().captureException(readonlyFailure, {
      source: "plugin",
      tags: { "petrinaut.plugin": "test" },
    }),
  );
  expect(sentry.captureException).toHaveBeenLastCalledWith(readonlyFailure, {
    tags: {
      "petrinaut.plugin": "test",
      "petrinaut.origin": "plugin",
      "petrinaut.source": "petrinaut",
      "petrinaut.mode": "saved",
    },
    contexts: {
      petrinaut: { mode: { kind: "saved", entityId: netBId }, readonly: true },
    },
  });

  // A draft turned into a saved net by Create reports as that net.
  await navigate(draftUrl);
  pressSave();
  await settle();
  const createdFailure = new Error("brunch failed");
  act(() =>
    editor().captureException(createdFailure, { source: "brunch.history" }),
  );
  expect(sentry.captureException).toHaveBeenLastCalledWith(createdFailure, {
    tags: {
      "petrinaut.origin": "brunch.history",
      "petrinaut.source": "petrinaut",
      "petrinaut.mode": "saved",
    },
    contexts: {
      petrinaut: {
        mode: { kind: "saved", entityId: createdId },
        readonly: false,
      },
    },
  });
});

/** Runs Brunch's save as its panel does once the user approves it. */
const agentSave = (
  documentId: string,
  signal = new AbortController().signal,
) => {
  const hostSave = observed.brunch?.hostSave;
  if (!hostSave) {
    throw new Error("The page gave Brunch no save");
  }
  return hostSave.save(documentId, signal);
};

test("Brunch's agent save writes the open net through the editor's Save, and settles once saved with the edits made meanwhile still dirty", async () => {
  await renderRoute(`/environments/${uuidA}`);
  renamePlace("A-agent");
  const submitted = editor().handle.doc();
  const release = holdNextWrite();

  const saved = agentSave(netAId);
  await settle();
  expect(topBar().persistPending).toBe(true);
  // Another agent save starts nothing meanwhile.
  await expect(agentSave(netAId)).resolves.toEqual({
    status: "not-started",
    reason: "A save of this net is already in progress.",
  });
  renamePlace("A-later");

  act(() => release());
  await settle();

  const decisionTime = graph.nets.get(netAId)?.revisions.at(-1)?.decisionTime;
  await expect(saved).resolves.toEqual({
    status: "saved",
    decisionTime,
    title: "A",
    stillDirty: true,
  });
  expect(graph.writes).toEqual([
    { kind: "update", entityId: netAId, title: "A", definition: submitted },
  ]);
  expect(topBar()).toMatchObject({
    isDirty: true,
    persistPending: false,
    loadedRevisionTime: decisionTime,
  });
  expect(topBar().revisions.map(({ title }) => title)).toEqual(["A", "A"]);
  expect(leaveIsBlocked()).toBe(true);

  // An aborted agent save rejects, and the write it started still lands.
  const releaseNext = holdNextWrite();
  const controller = new AbortController();
  const aborted = agentSave(netAId, controller.signal);
  controller.abort(new Error("Brunch stopped the turn"));
  await expect(aborted).rejects.toThrow("Brunch stopped the turn");
  act(() => releaseNext());
  await settle();
  expect(graph.writes).toHaveLength(2);
  expect(topBar()).toMatchObject({ isDirty: false, persistPending: false });
});

test("Brunch's agent save of a draft creates the net under the draft's id, in the session that offered it", async () => {
  await renderRoute(draftUrl);
  const draft = editor().handle;
  const offered = observed.brunch?.openDocument;
  const mounts = observed.brunchMounts;
  // Never saved, which is what makes the approval card say it creates.
  expect(observed.brunch?.hostSave?.read(createdId)).toMatchObject({
    lastSavedTime: null,
    refusal: null,
  });

  const saved = agentSave(createdId);
  await settle();

  const decisionTime = graph.nets
    .get(createdId)
    ?.revisions.at(-1)?.decisionTime;
  await expect(saved).resolves.toMatchObject({
    status: "saved",
    decisionTime,
    stillDirty: false,
  });
  expect(
    graph.writes.map(({ kind, entityId }) => ({ kind, entityId })),
  ).toEqual([{ kind: "create", entityId: createdId }]);
  expect(url()).toBe(`/environments/${uuidCreated}`);
  expect(editor().handle).toBe(draft);
  expect(topBar()).toMatchObject({ saveLabel: "Saved", isDirty: false });
  expect(observed.brunch?.openDocument).toBe(offered);
  expect(observed.brunchMounts).toBe(mounts);
});

/** The pointer Brunch's session was given for the open net's conversation. */
const conversationPointer = () => {
  const pointer = observed.brunch?.conversationPointer;
  if (!pointer) {
    throw new Error("Brunch's session was given no conversation pointer");
  }
  return pointer;
};

/** Opens `at` afresh, as a reload or another browser does. */
const reopen = async (at: string) => {
  cleanup();
  observed.editor = null;
  graph.cache.clear();
  await renderRoute(at);
};

test("a conversation started on a draft is written at its first save, in the draft's web, carries on through it, and opens again after it", async () => {
  graph.realConversations = true;
  await renderRoute(draftUrl);
  expect(conversationPointer().conversationId).toBeNull();
  const mounts = observed.brunchMounts;

  act(() => conversationPointer().start("draft-conversation"));
  await settle();
  // The draft's net doesn't exist yet, so nothing is written for it.
  expect(graph.conversations).toEqual([]);

  pressSave();
  await settle();
  // Written at the save, without waiting for another message.
  expect(graph.conversations).toHaveLength(1);
  expect(graph.conversationLinks).toHaveLength(1);
  act(() => conversationPointer().start("draft-conversation"));
  await settle();

  expect(graph.writes.map(({ kind }) => kind)).toEqual(["create"]);
  expect(url()).toBe(`/environments/${uuidCreated}`);
  expect(observed.brunchMounts).toBe(mounts);
  expect(graph.conversations).toEqual([
    expect.objectContaining({
      entityId: expect.toSatisfy(
        (id: string) => id.startsWith(`${webId}~`),
        `an entity id in the web ${webId}`,
      ),
      properties: expect.objectContaining({
        [conversationIdUrl]: "draft-conversation",
      }),
    }),
  ]);
  expect(graph.conversationLinks).toEqual([
    {
      leftEntityId: graph.conversations[0]?.entityId,
      rightEntityId: createdId,
    },
  ]);

  await reopen(`/environments/${uuidCreated}`);
  expect(conversationPointer().conversationId).toBe("draft-conversation");
});

test("a conversation on a draft left unsaved writes nothing, and its draft's URL reopens with none read, so Brunch derives the first conversation's id again", async () => {
  graph.realConversations = true;
  await renderRoute(draftUrl);
  act(() => conversationPointer().start("left-unsaved"));
  await settle();

  await reopen(draftUrl);

  expect(graph.nets.has(createdId)).toBe(false);
  expect(graph.conversations).toEqual([]);
  expect(graph.conversationLinks).toEqual([]);
  expect(conversationPointer().conversationId).toBeNull();
});

test("two drafts started separately have their own ids, and so their own conversations", async () => {
  graph.realConversations = true;
  await renderRoute("/environments/draft");
  const first = openDraft();
  act(() => conversationPointer().start("first-draft"));
  await settle();

  await reopen("/environments/draft");
  const second = openDraft();

  expect(second?.uuid).toBeDefined();
  expect(second?.uuid).not.toBe(first?.uuid);
  expect(conversationPointer().conversationId).toBeNull();
});

test("a conversation started on a draft whose Create another tab beat is written against that net when this tab moves to it", async () => {
  graph.realConversations = true;
  await renderRoute(draftUrl);
  act(() => conversationPointer().start("draft-conversation"));
  await settle();
  // Another tab of the same draft creates its net first.
  graph.nets.set(createdId, graphNet(createdId, "Other tab"));

  pressSave();
  await settle();

  expect(graph.writes.map(({ kind }) => kind)).toEqual(["create"]);
  expect(url()).toBe(`/environments/${uuidCreated}`);
  expect(graph.conversations).toEqual([
    expect.objectContaining({
      properties: expect.objectContaining({
        [conversationIdUrl]: "draft-conversation",
      }),
    }),
  ]);
  expect(graph.conversationLinks).toEqual([
    {
      leftEntityId: graph.conversations[0]?.entityId,
      rightEntityId: createdId,
    },
  ]);
});

test("a net the user may not edit reads no conversation", async () => {
  graph.realConversations = true;
  graph.nets.set(netBId, graphNet(netBId, "B", false));
  await renderRoute(`/environments/${uuidB}`);

  expect(editor().readonly).toBe(true);
  expect(
    [...graph.cache.keys()].filter((key) => key.startsWith("conversations:")),
  ).toEqual([]);

  // A net the user may edit does.
  graph.nets.set(netAId, graphNet(netAId, "A"));
  await reopen(`/environments/${uuidA}`);
  expect(
    [...graph.cache.keys()].filter((key) => key.startsWith("conversations:")),
  ).toHaveLength(1);
});

test("a draft saved after the user switches workspace is created in the draft's web", async () => {
  await renderRoute(draftUrl);

  act(() => workspace.switchTo("00000000-0000-4000-8000-0000000000ee"));
  await settle();
  expect(url()).toBe(draftUrl);
  pressSave();
  await settle();

  expect(graph.writes).toEqual([
    expect.objectContaining({ kind: "create", entityId: createdId }),
  ]);
});

test("a refused create with no visible process preserves the error and stays on the draft", async () => {
  graph.hiddenEntityIds.add(createdId);
  await renderRoute(draftUrl);

  const saved = agentSave(createdId);
  await settle();

  await expect(saved).resolves.toEqual({
    status: "unconfirmed",
    error: expect.stringContaining("Could not store entity"),
  });
  expect(url()).toBe(draftUrl);
  expect(topBar()).toMatchObject({
    saveLabel: "Save",
    isDirty: true,
    persistPending: false,
  });
});

test("picking an earlier revision tells Brunch of a version load, which Saves keep and opening another net clears", async () => {
  await renderRoute(`/environments/${uuidA}`);
  expect(observed.brunch?.versionLoad).toBeUndefined();
  editTitle("A2");
  pressSave();
  await settle();
  const [latest, first] = topBar().revisions;
  expect(first?.decisionTime).toBe(firstSaved);

  // The version the editor already shows is no version load.
  act(() => topBar().onLoadRevision(latest!));
  await settle();
  expect(observed.brunch?.versionLoad).toBeUndefined();

  act(() => topBar().onLoadRevision(first!));
  await settle();
  const versionLoad = observed.brunch?.versionLoad;
  expect(versionLoad).toEqual({
    id: expect.any(String),
    decisionTime: firstSaved,
  });

  editTitle("A3");
  pressSave();
  await settle();
  expect(topBar().revisions.map(({ title }) => title)).toEqual([
    "A3",
    "A2",
    "A",
  ]);
  expect(observed.brunch?.versionLoad).toBe(versionLoad);

  // Picking it again is another load, with a fresh id.
  act(() => topBar().onLoadRevision(topBar().revisions.at(-1)!));
  await settle();
  expect(observed.brunch?.versionLoad?.decisionTime).toBe(firstSaved);
  expect(observed.brunch?.versionLoad?.id).not.toBe(versionLoad?.id);

  await navigate(`/environments/${uuidB}`);
  await settle();
  expect(editor().title).toBe("B");
  expect(observed.brunch?.versionLoad).toBeUndefined();
});

test("leaving a net while Brunch's agent save of it is pending settles the save as unconfirmed, and its write still lands", async () => {
  await renderRoute(`/environments/${uuidA}`);
  renamePlace("A-agent");
  const release = holdNextWrite();
  const saved = agentSave(netAId);
  await settle();
  expect(topBar().persistPending).toBe(true);

  // The edits are still unsaved, so leaving asks to discard them.
  await navigate(`/environments/${uuidB}`);
  act(() => observed.alert?.callback?.());
  await settle();
  expect(topBar().title).toBe("B");
  await expect(saved).resolves.toEqual({
    status: "unconfirmed",
    error: "The editor reloaded before the save was confirmed.",
  });

  act(() => release());
  await settle();
  expect(graph.writes.map(({ entityId }) => entityId)).toEqual([netAId]);
  expect(topBar()).toMatchObject({ title: "B", persistPending: false });
  expect(url()).toBe(`/environments/${uuidB}`);
});

test("an update save's editability reaches its own load, including Brunch's save state, and never a later load of the same net", async () => {
  await renderRoute(`/environments/${uuidA}`);
  const firstHandle = editor().handle;
  const readSaveState = observed.brunch?.hostSave?.read;
  editTitle("A2");
  expect(readSaveState?.(netAId).refusal).toBeNull();

  // A save after which the user may no longer edit: the same load turns
  // read-only, keeping its handle, and Brunch's save state refuses.
  graph.editableAfterWrite = false;
  pressSave();
  await settle();
  expect(editor()).toMatchObject({ readonly: true, handle: firstHandle });
  expect(readSaveState?.(netAId).refusal).toBe(
    "The user can't edit this net, so they can't save it.",
  );
});

test("an update save finishing after the user picks a revision of the same net leaves that later load's editability as it was", async () => {
  await renderRoute(`/environments/${uuidA}`);
  editTitle("A2");
  pressSave();
  await settle();
  graph.editableAfterWrite = false;
  editTitle("A3");
  const release = holdNextWrite();
  pressSave();
  await settle();
  const [, earlier] = topBar().revisions;
  act(() => topBar().onLoadRevision(earlier!));
  await settle();
  const pickedHandle = editor().handle;

  act(() => release());
  await settle();
  expect(graph.nets.get(netAId)?.editable).toBe(false);
  expect(editor()).toMatchObject({ readonly: false, handle: pickedHandle });
  // Brunch's save state refuses only because the picked revision is unedited.
  expect(observed.brunch?.hostSave?.read(netAId).refusal).toBe(
    "There are no unsaved changes to save.",
  );
});
