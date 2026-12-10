/** The app's route map — one ownership-guarded Flue conversation door. */

// Installs telemetry before anything else evaluates; the named import below only reads its shutdown.
// oxlint-disable-next-line import/no-duplicates
import "./server/telemetry-bootstrap.ts";
import { readFile } from "node:fs/promises";

import { anthropicProvider } from "@earendil-works/pi-ai/providers/anthropic";
import { instrument, setProvider } from "@flue/runtime";
import { createAgentRouter } from "@flue/runtime/routing";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";

import {
  browserExecutedToolNames,
  browserToolFacts,
  brunchRoutes,
  brunchTools,
  hashDraftReadingsRoute,
} from "@hashintel/brunch-agent";
import { getLatestNetDefinitionToolName } from "@hashintel/petrinaut-core";
import {
  createLiveToolBroadcaster,
  createLiveToolObserver,
  liveToolResponse,
  liveToolRouteSegment,
} from "@local/flue-aisdk-transport/server";

import { agents } from "./agents/index.ts";
import { brunchEnv } from "./env.ts";
import {
  ChatModelConfigurationError,
  verifyChatModel,
} from "./server/chat-model-configuration.ts";
import { healthHandler } from "./server/health.ts";
import { assetHandler } from "./server/http/assets.ts";
import { createBrowserCallRouter } from "./server/http/browser-calls.ts";
import {
  createAgentCors,
  parseCorsAllowedOrigins,
} from "./server/http/cors.ts";
import {
  draftReadingsHandler,
  draftReadingsLimit,
  requireJsonBody,
} from "./server/http/hash-draft-readings.ts";
import { hashSessionActor } from "./server/http/hash-session-actor.ts";
import {
  hashTurnLimit,
  type TurnWindows,
} from "./server/http/hash-turn-limit.ts";
import { agentOwnershipGuard } from "./server/http/ownership.ts";
import { logger } from "./server/logger.ts";
import { createModelCallScope } from "./server/model-call-scope.ts";
import {
  chronologyLogMessage,
  createTurnChronologyObserver,
} from "./server/observe-turn-chronology.ts";
import { openaiProviderWithAddedModels } from "./server/openai-provider.ts";
import { openrouterProviderWithAddedModels } from "./server/openrouter-provider.ts";
import { createStepARequestAccounting } from "./server/provider-accounting.ts";
import {
  claimModelStreamIdleRetry,
  modelStreamIdleTimeoutDefaults,
  modelAdmissionScope,
  withBufferedToolAdmission,
} from "./server/provider-admission.ts";
import { diagnostics } from "./server/runtime-diagnostics.ts";
import { withShortIds } from "./server/short-ids.ts";
import { shutdownBrunchTelemetry } from "./server/telemetry-bootstrap.ts";
import { recordOperationalFailure } from "./server/telemetry.ts";
import { installTrailingNetBlock } from "./server/trailing-net-block.ts";
import { netViews } from "./shared/conversation/net-freshness.ts";

import type { Provider } from "@earendil-works/pi-ai";

// Failed runtime events (tools, turns, tasks, compaction, operations,
// settlement, recovery) reach the server log with their runtime IDs; the
// OpenTelemetry instrument stays content-free and this one adds no spans.
instrument({
  key: Symbol.for("brunch.runtime-diagnostics"),
  observe: diagnostics.observe,
  interceptor: (_operation, _context, next) => next(),
  dispose() {},
});
const production = process.env.NODE_ENV === "production";
const mountedAgents = agents.filter(
  ({ devOnly, productionSwitch }) =>
    !production ||
    (devOnly !== true &&
      (productionSwitch === undefined ||
        process.env[productionSwitch] === "true")),
);
const mountedAgentNames = new Set(
  mountedAgents.map(({ agent }) => agent.agentName),
);
// Each agent gets its own live-tool channel, so two agents never share one
// for the same instance ID.
const liveToolBroadcasters = new Map(
  mountedAgents.map(({ agent }) => {
    const broadcaster = createLiveToolBroadcaster();
    const observer = createLiveToolObserver(broadcaster, agent.agentName);
    instrument({
      key: Symbol.for(`brunch.live-pending-tools:${agent.agentName}`),
      observe: observer.observe,
      interceptor: (_operation, _context, next) => next(),
      dispose() {
        observer.dispose();
        broadcaster.close();
      },
    });
    return [agent.agentName, broadcaster] as const;
  }),
);
// One line per settled submission: every model request with its time to
// first event and each tool call's argument-streaming profile, so a provider
// stall reads differently from slow generation. Ids and durations only.
for (const { agent } of mountedAgents) {
  const turnChronologyObserver = createTurnChronologyObserver(
    agent.agentName,
    (chronology) => logger.info(chronologyLogMessage, chronology),
  );
  instrument({
    key: Symbol.for(`brunch.turn-chronology:${agent.agentName}`),
    observe: turnChronologyObserver.observe,
    interceptor: (_operation, _context, next) => next(),
    dispose: turnChronologyObserver.dispose,
  });
}
// Scope follows the runtime's submission execution, not the HTTP request that
// merely queues it. It is ephemeral attempt policy, never a proposal/state ledger.
const admissionScope = modelAdmissionScope;
// Honoured only under `NODE_ENV=test`, so these stay out of `brunchEnv`.
const modelStreamTimeoutEnv = {
  cancellationMs: "BRUNCH_MODEL_STREAM_CANCELLATION_TIMEOUT_MS",
  firstEventMs: "BRUNCH_MODEL_STREAM_FIRST_EVENT_TIMEOUT_MS",
  idleMs: "BRUNCH_MODEL_STREAM_IDLE_TIMEOUT_MS",
  reasoningStartMs: "BRUNCH_MODEL_STREAM_REASONING_START_TIMEOUT_MS",
} as const;
const modelStreamTimeout = (environmentName: string, productionMs: number) => {
  if (process.env.NODE_ENV !== "test") return productionMs;
  const configured = process.env[environmentName];
  if (configured === undefined) return productionMs;
  const milliseconds = Number(configured);
  if (!Number.isSafeInteger(milliseconds) || milliseconds <= 0) {
    throw new Error(`${environmentName} must be a positive integer.`);
  }
  return milliseconds;
};
const modelStreamIdleTimeoutMs = modelStreamTimeout(
  modelStreamTimeoutEnv.idleMs,
  modelStreamIdleTimeoutDefaults.idleTimeoutMs,
);
const modelStreamFirstEventTimeoutMs = modelStreamTimeout(
  modelStreamTimeoutEnv.firstEventMs,
  modelStreamIdleTimeoutDefaults.firstEventTimeoutMs,
);
const modelStreamReasoningStartTimeoutMs = modelStreamTimeout(
  modelStreamTimeoutEnv.reasoningStartMs,
  modelStreamIdleTimeoutDefaults.reasoningStartTimeoutMs,
);
const modelStreamCancellationTimeoutMs = modelStreamTimeout(
  modelStreamTimeoutEnv.cancellationMs,
  modelStreamIdleTimeoutDefaults.cancellationTimeoutMs,
);
// The model call a provider stream belongs to, so its timeout line can be
// joined to the submission's chronology line.
const modelCallScope = createModelCallScope();
instrument({
  key: Symbol.for("brunch.model-call-scope"),
  observe() {},
  interceptor: modelCallScope.interceptor,
  dispose() {},
});
instrument({
  key: Symbol.for("brunch.buffered-tool-admission"),
  observe() {},
  interceptor(operation, context, next) {
    if (operation.type === "agent" && context.agentName !== undefined)
      return admissionScope.run(
        mountedAgentNames.has(context.agentName)
          ? { idleRetryAvailable: true }
          : false,
        next,
      );
    if (operation.type === "task") return admissionScope.run(false, next);
    return next();
  },
  dispose() {},
});
// On a model that takes it, the net after the latest change rides last in
// each mounted agent's own model request, replaced every time; see
// `trailing-net-block.ts`.
const trailingNetBlock = installTrailingNetBlock({
  agentNames: mountedAgentNames,
  tracker: netViews,
});
const accounting = createStepARequestAccounting(
  process.env[brunchEnv.stepAAccounting],
);
if (accounting) {
  instrument({
    key: Symbol.for("brunch.step-a-request-accounting"),
    observe() {},
    interceptor: accounting.interceptor,
    dispose() {},
  });
}
// The Pi AI patch preserves complete Anthropic schemas independently of strict
// generation. Retained contracts and removal proofs: docs/dependency-patches.md.
const browserToolNames = browserExecutedToolNames;
const mixedToolNames = new Set([
  ...browserExecutedToolNames,
  brunchTools.ping,
  brunchTools.ledgerCommit,
  // The Ledger map and the basis query under each agent's name.
  brunchTools.ledgerCompile,
  brunchTools.ledgerQuery,
  brunchTools.activateSkill,
  brunchTools.readSkillResource,
  brunchTools.queryBasis,
  brunchTools.ledgerQueryBasis,
]);
/** Every read of the net, whichever agent's. */
const netReadToolNames = [...browserExecutedToolNames].filter(
  (toolName) => browserToolFacts(toolName).observesNet,
);
// Running these beside their dependency would answer from the previous result.
const dependentToolNames = new Map([
  [brunchTools.queryBasis, netReadToolNames],
  [brunchTools.ledgerQueryBasis, netReadToolNames],
  [brunchTools.ledgerCompile, [brunchTools.ledgerCommit]],
  [brunchTools.ledgerQuery, [brunchTools.ledgerCommit]],
  [brunchTools.draftPetrinautExperiment, [getLatestNetDefinitionToolName]],
]);
const registerAdmittedProvider = (rawProvider: Provider) => {
  const provider = trailingNetBlock.wrap(withShortIds(rawProvider));
  setProvider(
    withBufferedToolAdmission(
      accounting?.wrap(
        provider,
        () => typeof admissionScope.getStore() === "object",
      ) ?? provider,
      () => typeof admissionScope.getStore() === "object",
      browserToolNames,
      {
        cancellationTimeoutMs: modelStreamCancellationTimeoutMs,
        mixedToolNames,
        dependentToolNames,
        claimRetry: () => claimModelStreamIdleRetry(admissionScope.getStore()),
        firstEventTimeoutMs: modelStreamFirstEventTimeoutMs,
        idleTimeoutMs: modelStreamIdleTimeoutMs,
        reasoningStartTimeoutMs: modelStreamReasoningStartTimeoutMs,
        onIdleTimeout: (timeout) =>
          diagnostics.note("provider.timeout", {
            ...modelCallScope.current(),
            ...timeout,
          }),
        onOutputLimit: (limit) =>
          diagnostics.note("provider.output-limit", {
            ...modelCallScope.current(),
            ...limit,
          }),
      },
    ),
  );
};
const chatProviders = [
  anthropicProvider(),
  openaiProviderWithAddedModels(),
  openrouterProviderWithAddedModels(),
];
for (const provider of chatProviders) registerAdmittedProvider(provider);

// Production refuses to start without a usable chat model, as it does without
// database configuration; otherwise every chat fails at its first model call.
// A provider outage only warns, so it cannot keep replacement tasks down.
if (process.env.NODE_ENV === "production") {
  try {
    const verification = await verifyChatModel(chatProviders);
    if (!verification.verified) {
      diagnostics.note("model.configuration", {
        verified: false,
        reason: verification.reason,
      });
    } else if (verification.shutdownDate) {
      diagnostics.note("model.configuration", {
        verified: true,
        shutdownDate: verification.shutdownDate,
      });
    }
  } catch (error) {
    diagnostics.report("model.configuration", error);
    // The process exits right after this, so flush the failure span first.
    await recordOperationalFailure("model_configuration", error);
    try {
      await shutdownBrunchTelemetry();
    } catch {
      // The model configuration failure remains the authoritative startup cause.
    }
    // Node prints an uncaught error's message, stack and cause to stderr, and
    // an error from other code may quote the credential it was handed.
    throw error instanceof ChatModelConfigurationError
      ? error
      : new Error(
          "Chat model verification failed; the model.configuration diagnostic records its type.",
        );
  }
}

const app = new Hono();

// The website's agents answer its browsers' JavaScript without credentials;
// the HASH agent answers only HASH's origins, which send the user's session.
const agentCors = createAgentCors(
  parseCorsAllowedOrigins(process.env[brunchEnv.corsAllowedOrigins]),
);
const hashCors = createAgentCors(
  parseCorsAllowedOrigins(process.env[brunchEnv.hashCorsAllowedOrigins], {
    variable: brunchEnv.hashCorsAllowedOrigins,
    wildcards: false,
  }),
  { sessionCredentials: true },
);
// One session cache for the HASH agent's routes and the identity route.
const resolveSessionActor = hashSessionActor({
  apiOrigin: process.env[brunchEnv.apiOrigin],
});
const hashTurnWindows: TurnWindows = new Map();
// The signed-in user's actor key, which the page needs to address their
// conversations and which tells it Brunch will serve them. It sits under the
// HASH agent's mount, so the ingress rule for the agents covers it, and is
// registered before that mount: its ownership guard would read `identity` as
// a conversation instance.
if (mountedAgents.some(({ route }) => route === brunchRoutes.hashAgent)) {
  app.use(brunchRoutes.hashIdentity, hashCors, resolveSessionActor);
  app.get(brunchRoutes.hashIdentity, (context) => {
    // The answer names the session's user, so no cache may keep it.
    context.header("Cache-Control", "no-store");
    return context.json({ actorKey: context.get("hashSessionActorKey") });
  });
}
// A request body is held whole before any route reads it: the ownership
// guard and the browser-call routes parse it before the turn limit counts it.
// The hash-api hop the HASH route replaced applied the same limit.
const agentBodyLimit = bodyLimit({
  maxSize: 16 * 1024 * 1024,
  onError: (context) => context.json({ error: "request too large" }, 413),
});
// Readings of the signed-in person's unsent draft: one model request beside
// the HASH agent, never a turn, so it binds no conversation and counts apart
// from the turn limit. Registered before the mount for the identity route's
// reason.
if (mountedAgents.some(({ route }) => route === brunchRoutes.hashAgent)) {
  app.use(hashDraftReadingsRoute, hashCors);
  app.post(
    hashDraftReadingsRoute,
    requireJsonBody,
    agentBodyLimit,
    resolveSessionActor,
    draftReadingsLimit(),
    draftReadingsHandler({ providers: chatProviders }),
  );
}
for (const { route, aliases = [], agent } of mountedAgents) {
  const broadcaster = liveToolBroadcasters.get(agent.agentName);
  if (broadcaster === undefined)
    throw new Error(`No live-tool channel for ${agent.agentName}.`);
  const sessionActor = route === brunchRoutes.hashAgent;
  for (const segment of [route, ...aliases]) {
    const mount = `${brunchRoutes.agents}/${segment}`;
    app.use(`${mount}/*`, sessionActor ? hashCors : agentCors);
    app.use(`${mount}/*`, agentBodyLimit);
    if (sessionActor) app.use(`${mount}/*`, resolveSessionActor);
    app.use(
      `${mount}/*`,
      agentOwnershipGuard(`${mount}/`, agent.agentName, { sessionActor }),
    );
    if (sessionActor)
      app.use(
        `${mount}/*`,
        hashTurnLimit({ mountPrefix: `${mount}/`, windows: hashTurnWindows }),
      );
    app.get(`${mount}/:id/${liveToolRouteSegment}`, (context) =>
      liveToolResponse(broadcaster, {
        instanceId: context.req.param("id"),
        request: context.req.raw,
      }),
    );
    app.route(mount, createBrowserCallRouter(agent.agentName));
    app.route(mount, createAgentRouter(agent));
  }
}

app.get(brunchRoutes.health, healthHandler);

const uiRoot = new URL(
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- import.meta.env is absent when Node executes this module directly.
  import.meta.env?.DEV === false ? "./client/" : "../",
  import.meta.url,
);

app.get("/", async (c) =>
  c.html(await readFile(new URL("index.html", uiRoot), "utf8")),
);

app.get("/assets/*", assetHandler(uiRoot));

export default app;
