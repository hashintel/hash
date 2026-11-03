/**
 * The agent API as the chat calls it. Every call answers a value or throws
 * an `AgentApiError` carrying the server's message; a turn yields its
 * events as they stream.
 */

import { readNdjson } from "./ndjson";

import type {
  AgentSettings,
  CatalogueEntry,
  Effort,
  Proposal,
  ServerEvent,
} from "./protocol";

export const agentApiBase = "/api/agent";

export class AgentApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "AgentApiError";
    this.status = status;
  }
}

const call = async <T>(
  path: string,
  init: RequestInit = {},
): Promise<Response & { json: () => Promise<T> }> => {
  const response = await fetch(`${agentApiBase}${path}`, {
    ...init,
    headers: { "content-type": "application/json", ...init.headers },
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as {
      error?: string;
    } | null;
    throw new AgentApiError(
      response.status,
      body?.error ?? `${response.status} ${response.statusText}`,
    );
  }
  return response;
};

const getJson = async <T>(path: string, init?: RequestInit): Promise<T> =>
  (await call<T>(path, init)).json();

export interface TurnOptions {
  text: string;
  model?: string;
  effort?: Effort;
}

export interface SettingsChange {
  model?: string;
  effort?: Effort;
  /** Provider id → key; an empty string removes it. */
  credentials?: Record<string, string>;
}

export const agentClient = {
  settings: () => getJson<AgentSettings>("/settings"),
  updateSettings: (change: SettingsChange) =>
    getJson<AgentSettings>("/settings", {
      method: "PUT",
      body: JSON.stringify(change),
    }),
  models: () => getJson<CatalogueEntry[]>("/models"),
  createConversation: async () =>
    (await getJson<{ id: string }>("/conversations", { method: "POST" })).id,
  /** One turn's events, in order; ends when the server closes the stream. */
  turn: async function* (
    conversationId: string,
    options: TurnOptions,
    signal: AbortSignal,
  ): AsyncGenerator<ServerEvent> {
    const response = await call(
      `/conversations/${encodeURIComponent(conversationId)}/messages`,
      { method: "POST", body: JSON.stringify(options), signal },
    );
    if (response.body === null) {
      throw new AgentApiError(response.status, "the turn came back empty");
    }
    for await (const value of readNdjson(response.body)) {
      yield value as ServerEvent;
    }
  },
  decide: async (
    conversationId: string,
    proposalId: string,
    decision: "accept" | "reject",
  ) =>
    (
      await getJson<{ proposal: Proposal }>(
        `/conversations/${encodeURIComponent(conversationId)}/proposals/${encodeURIComponent(proposalId)}/${decision}`,
        { method: "POST" },
      )
    ).proposal,
};

export type AgentClient = typeof agentClient;
