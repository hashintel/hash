/**
 * The agent's HTTP API, as one Web `fetch` handler: settings, the model
 * catalogue, conversations, a message turn streamed as NDJSON, and, under
 * `archinaut dev` only, proposals the author accepts. The dev server mounts
 * it as Vite middleware; `archinaut serve` mounts it beside the built site.
 *
 *   GET  /api/agent/settings                         model, effort, mode, which keys are set
 *   PUT  /api/agent/settings                         dev: change model, effort, keys
 *   GET  /api/agent/models                           providers, suggested models, readiness
 *   POST /api/agent/conversations                    a new conversation
 *   GET  /api/agent/conversations/:id                its messages, views, proposals
 *   POST /api/agent/conversations/:id/messages       {text, model?, effort?} → NDJSON events
 *   POST /api/agent/conversations/:id/proposals/:pid/{accept,reject}   dev
 */

import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";

import { z } from "zod";

import { createEditGuard, type EditGuard } from "../edit-guard";
import { runTurn, systemRules, type AgentEvent } from "../loop";
import {
  defaultEffort,
  defaultModelId,
  type Credentials,
  type ModelRegistry,
} from "../model/registry";
import { createTools } from "../tools";
import { createBundleSource } from "./bundle-source";
import {
  createMemoryStore,
  type Conversation,
  type ConversationStore,
  type Proposal,
} from "./conversations";

import type { Effort } from "../model/provider";

export const agentApiPrefix = "/api/agent";

const effortSchema = z.enum(["low", "medium", "high", "max"]);

export type AgentServerMode =
  | {
      kind: "dev";
      /** Absolute repository root. */
      root: string;
      /** Repo-relative directories proposals may touch. */
      editableDirectories: string[];
    }
  | {
      kind: "published";
      /** The models a reader may pick; the first is the default. */
      allowedModels: string[];
    };

export interface AgentServerOptions {
  mode: AgentServerMode;
  bundleRoot: string;
  registry: ModelRegistry;
  /** Keys given at start, by provider id; dev may add more at run time. */
  credentials: Credentials;
  model?: string;
  effort?: Effort;
  store?: ConversationStore;
}

/** What `GET /settings` answers: never a key, only which providers have one. */
export interface AgentSettings {
  mode: AgentServerMode["kind"];
  model: string;
  effort: Effort;
  keys: Record<string, true>;
  /** Published only: the models a reader may pick. */
  allowedModels?: string[];
}

/** In-flight events the chat renders, beyond the loop's own. */
export type ServerEvent =
  | AgentEvent
  | { type: "view"; id: string; view: Conversation["views"][number] }
  | { type: "proposal"; proposal: Proposal }
  | { type: "error"; message: string };

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const errorOf = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

const isLoopback = (hostname: string): boolean =>
  hostname === "localhost" ||
  hostname === "127.0.0.1" ||
  hostname === "[::1]" ||
  hostname === "::1";

/**
 * Under dev the API reads keys and writes files, so it answers only a page
 * served from this machine: a loopback Host, and an Origin, when the
 * browser sends one, on the same host. That keeps another site's page, or a
 * DNS-rebound name, from driving it.
 */
const fromThisMachine = (request: Request): boolean => {
  const url = new URL(request.url);
  if (!isLoopback(url.hostname)) {
    return false;
  }
  const origin = request.headers.get("origin");
  return origin === null || new URL(origin).host === url.host;
};

const settingsSchema = z.object({
  model: z.string().min(1).optional(),
  effort: effortSchema.optional(),
  /** Provider id → key; an empty string removes it. */
  credentials: z.record(z.string(), z.string()).optional(),
});

const messageSchema = z.object({
  text: z.string().min(1),
  model: z.string().min(1).optional(),
  effort: effortSchema.optional(),
});

export const createAgentHandler = (options: AgentServerOptions) => {
  const { mode, registry } = options;
  const store = options.store ?? createMemoryStore();
  const bundles = createBundleSource(options.bundleRoot);
  const credentials: Credentials = { ...options.credentials };
  const configured = options.model ?? defaultModelId;
  const settings = {
    // A published server's default is always one it offers.
    model:
      mode.kind === "published" && !mode.allowedModels.includes(configured)
        ? (mode.allowedModels[0] ?? configured)
        : configured,
    effort: options.effort ?? defaultEffort,
  };
  const guard: EditGuard | null =
    mode.kind === "dev"
      ? createEditGuard({
          root: mode.root,
          allowedDirectories: mode.editableDirectories,
        })
      : null;

  const describeSettings = (): AgentSettings => ({
    mode: mode.kind,
    model: settings.model,
    effort: settings.effort,
    keys: Object.fromEntries(
      Object.keys(credentials).map((provider) => [provider, true as const]),
    ),
    ...(mode.kind === "published" ? { allowedModels: mode.allowedModels } : {}),
  });

  const turn = (
    conversationId: string,
    text: string,
    model: string,
    effort: Effort,
    signal: AbortSignal,
  ): Response => {
    const resolution = registry.resolve(model, effort, credentials);
    if (!resolution.ok) {
      return json({ error: resolution.reason }, 400);
    }
    const history =
      store.update(conversationId, (conversation) => ({
        ...conversation,
        busy: true,
      }))?.messages ?? [];
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start: async (controller) => {
        const emit = (event: ServerEvent): void => {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        };
        const user = {
          role: "user" as const,
          parts: [{ type: "text" as const, text }],
        };
        try {
          const { reader, architecture } = await bundles.current();
          const tools = createTools({
            bundle: reader,
            guard,
            onView: (view) => {
              const drawn = { ...view, id: randomUUID() };
              store.update(conversationId, (conversation) => ({
                ...conversation,
                views: [...conversation.views, drawn],
              }));
              emit({ type: "view", id: drawn.id, view: drawn });
            },
            onProposal: (input) => {
              const proposal: Proposal = {
                ...input,
                id: randomUUID(),
                status: "open",
              };
              store.update(conversationId, (conversation) => ({
                ...conversation,
                proposals: [...conversation.proposals, proposal],
              }));
              emit({ type: "proposal", proposal });
              return proposal.id;
            },
          });
          const added = await runTurn({
            provider: resolution.provider,
            system: { rules: systemRules, reference: architecture },
            messages: [...history, user],
            tools,
            emit,
            signal,
          });
          // The turn joins the history only once it completed, so a failed
          // turn leaves the conversation as it was and can be retried.
          store.update(conversationId, (conversation) => ({
            ...conversation,
            messages: [...conversation.messages, user, ...added],
          }));
        } catch (cause) {
          emit({ type: "error", message: errorOf(cause) });
        } finally {
          store.update(conversationId, (conversation) => ({
            ...conversation,
            busy: false,
          }));
          controller.close();
        }
      },
    });
    return new Response(body, {
      headers: {
        "content-type": "application/x-ndjson",
        "cache-control": "no-store",
      },
    });
  };

  const settle = (
    conversationId: string,
    proposal: Proposal,
    status: Proposal["status"],
  ): Response => {
    const settled = { ...proposal, status };
    store.update(conversationId, (conversation) => ({
      ...conversation,
      proposals: conversation.proposals.map((candidate) =>
        candidate.id === proposal.id ? settled : candidate,
      ),
    }));
    return json({ proposal: settled });
  };

  const decide = async (
    conversationId: string,
    proposal: Proposal,
    decision: "accept" | "reject",
  ): Promise<Response> => {
    if (proposal.status !== "open") {
      return json({ error: `proposal already ${proposal.status}` }, 409);
    }
    if (decision === "reject") {
      return settle(conversationId, proposal, "rejected");
    }
    // Checked again: the guard's roots, and the file as it is now.
    const verdict = guard?.check(proposal);
    if (verdict === undefined || !verdict.ok) {
      return json({ error: verdict?.reason ?? "edits are dev only" }, 403);
    }
    const current = await readFile(verdict.absolutePath, "utf8").catch(
      () => "",
    );
    if (current !== proposal.before) {
      return json(
        {
          error: `${proposal.path} changed since the proposal was made; ask again`,
        },
        409,
      );
    }
    await writeFile(verdict.absolutePath, proposal.after);
    return settle(conversationId, proposal, "accepted");
  };

  const route = async (request: Request): Promise<Response> => {
    const path = new URL(request.url).pathname
      .slice(agentApiPrefix.length)
      .replace(/\/+$/u, "");
    const segments = path.split("/").filter((segment) => segment !== "");
    const [head, id, sub, proposalId, action] = segments;
    const method = request.method;

    if (head === "settings" && segments.length === 1) {
      if (method === "GET") {
        return json(describeSettings());
      }
      if (method === "PUT") {
        if (mode.kind !== "dev") {
          return json(
            { error: "settings are fixed when the server starts" },
            403,
          );
        }
        const parsed = settingsSchema.safeParse(
          await request.json().catch(() => null),
        );
        if (!parsed.success) {
          return json({ error: z.prettifyError(parsed.error) }, 400);
        }
        for (const [provider, key] of Object.entries(
          parsed.data.credentials ?? {},
        )) {
          if (key === "") {
            delete credentials[provider];
          } else {
            credentials[provider] = key;
          }
        }
        settings.model = parsed.data.model ?? settings.model;
        settings.effort = parsed.data.effort ?? settings.effort;
        return json(describeSettings());
      }
    }

    if (head === "models" && segments.length === 1 && method === "GET") {
      const catalogue = registry.catalogue(credentials);
      return json(
        mode.kind === "dev"
          ? catalogue
          : catalogue
              .map((entry) => ({
                ...entry,
                models: entry.models.filter((model) =>
                  mode.allowedModels.includes(model.id),
                ),
              }))
              .filter((entry) => entry.models.length > 0),
      );
    }

    if (head === "conversations") {
      if (segments.length === 1 && method === "POST") {
        return json({ id: store.create().id }, 201);
      }
      const conversation = id === undefined ? undefined : store.get(id);
      if (conversation === undefined) {
        return json({ error: "no such conversation" }, 404);
      }
      if (segments.length === 2 && method === "GET") {
        const { busy: _busy, ...rest } = conversation;
        return json(rest);
      }
      if (sub === "messages" && segments.length === 3 && method === "POST") {
        const parsed = messageSchema.safeParse(
          await request.json().catch(() => null),
        );
        if (!parsed.success) {
          return json({ error: z.prettifyError(parsed.error) }, 400);
        }
        if (conversation.busy) {
          return json(
            { error: "a turn is already running in this conversation" },
            409,
          );
        }
        const model = parsed.data.model ?? settings.model;
        if (mode.kind === "published" && !mode.allowedModels.includes(model)) {
          return json({ error: `model ${model} is not offered here` }, 403);
        }
        return turn(
          conversation.id,
          parsed.data.text,
          model,
          parsed.data.effort ?? settings.effort,
          request.signal,
        );
      }
      if (
        sub === "proposals" &&
        segments.length === 5 &&
        method === "POST" &&
        (action === "accept" || action === "reject")
      ) {
        if (mode.kind !== "dev") {
          return json({ error: "edits are dev only" }, 403);
        }
        const proposal = conversation.proposals.find(
          (candidate) => candidate.id === proposalId,
        );
        return proposal === undefined
          ? json({ error: "no such proposal" }, 404)
          : decide(conversation.id, proposal, action);
      }
    }
    return json({ error: `no route ${method} ${agentApiPrefix}${path}` }, 404);
  };

  return async (request: Request): Promise<Response> => {
    if (mode.kind === "dev" && !fromThisMachine(request)) {
      return json(
        { error: "the dev agent answers only pages served from this machine" },
        403,
      );
    }
    try {
      return await route(request);
    } catch (cause) {
      return json({ error: errorOf(cause) }, 500);
    }
  };
};

export type AgentHandler = ReturnType<typeof createAgentHandler>;
