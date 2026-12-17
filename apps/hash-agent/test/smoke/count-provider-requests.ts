/**
 * Preloaded into the server process by the smoke driver (`NODE_OPTIONS=--import`):
 * counts every HTTP request to the model provider's API in a JSON-lines ledger
 * and refuses, without sending, any request beyond the budget. Erasable
 * TypeScript only: `yarn` and `tsx`'s own processes load it through Node's
 * type stripping, before any TypeScript loader.
 *
 * - `SMOKE_REQUEST_LEDGER`: the ledger file; it persists across driver runs, so
 *   a retried run counts against the same budget.
 * - `SMOKE_REQUEST_BUDGET`: the most requests the ledger may record.
 *
 * Records the path, the number of tools the request declares and whether it
 * names a prompt cache key (both read from its JSON body), its status and,
 * for a refusal by the provider, its error code when that is one of
 * `safeErrorCodes`. Never records headers, which carry the API key, nor an
 * error body, which may echo the request or the account.
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";

const ledger = process.env.SMOKE_REQUEST_LEDGER;
const budget = Number(process.env.SMOKE_REQUEST_BUDGET ?? 0);
/**
 * The provider API hosts the meter counts. A driver refuses, before any
 * request, a model whose API is elsewhere: the meter would let its requests
 * through uncounted, so a dry run would spend.
 */
export const meteredProviderHosts: ReadonlySet<string> = new Set([
  "api.anthropic.com",
  "api.openai.com",
  "openrouter.ai",
]);

/** Provider error types and codes that name a kind of failure and carry nothing of the request or account. */
const safeErrorCodes: ReadonlySet<string> = new Set([
  // Anthropic `error.type`
  "invalid_request_error",
  "authentication_error",
  "permission_error",
  "not_found_error",
  "request_too_large",
  "rate_limit_error",
  "api_error",
  "overloaded_error",
  "billing_error",
  // OpenAI `error.code`
  "rate_limit_exceeded",
  "insufficient_quota",
  "invalid_api_key",
  "model_not_found",
  "context_length_exceeded",
  "server_error",
]);

/** The first of the error body's `error.code` and `error.type` that `safeErrorCodes` lists, if any. */
const safeErrorCode = (body: string): string | undefined => {
  try {
    const { error } = JSON.parse(body) as {
      error?: { code?: unknown; type?: unknown };
    };
    return [error?.code, error?.type].find(
      (value): value is string =>
        typeof value === "string" && safeErrorCodes.has(value),
    );
  } catch {
    return undefined;
  }
};

const record = (path: string, entry: Record<string, unknown>) =>
  appendFileSync(
    path,
    `${JSON.stringify({ ...entry, at: new Date().toISOString(), pid: process.pid })}\n`,
  );

const sent = (path: string) =>
  existsSync(path)
    ? readFileSync(path, "utf8")
        .split("\n")
        .filter((line) => line.includes('"event":"request"')).length
    : 0;

/**
 * What the request body declares, when it is a JSON string: its tools (top
 * level, or in OpenAI Responses `additional_tools` input items, where pi-ai
 * declares them for models that take mid-conversation tool changes) and
 * whether it names a prompt cache key.
 */
const bodyFacts = (body: unknown): Record<string, unknown> => {
  if (typeof body !== "string") return {};
  try {
    const parsed = JSON.parse(body) as {
      tools?: unknown;
      input?: unknown;
      prompt_cache_key?: unknown;
    };
    const items = Array.isArray(parsed.input)
      ? (parsed.input as { type?: unknown; tools?: unknown }[])
      : [];
    const additional = items.filter(
      (item) => item.type === "additional_tools" && Array.isArray(item.tools),
    );
    return {
      tools: Array.isArray(parsed.tools) ? parsed.tools.length : 0,
      additionalTools: additional.map(
        (item) => (item.tools as unknown[]).length,
      ),
      promptCacheKey: typeof parsed.prompt_cache_key === "string",
    };
  } catch {
    return {};
  }
};

const urlOf = (input: string | URL | Request) =>
  new URL(
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url,
  );

if (ledger !== undefined) {
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = urlOf(input);
    if (!meteredProviderHosts.has(url.hostname)) return original(input, init);
    const used = sent(ledger);
    if (used >= budget) {
      record(ledger, {
        event: "refused",
        path: url.pathname,
        used,
        budget,
        ...bodyFacts(init?.body),
      });
      throw new Error(`Smoke budget of ${budget} model requests is spent.`);
    }
    const n = used + 1;
    record(ledger, {
      event: "request",
      n,
      path: url.pathname,
      ...bodyFacts(init?.body),
    });
    const response = await original(input, init);
    const errorCode = response.ok
      ? undefined
      : safeErrorCode(await response.clone().text());
    record(ledger, {
      event: "response",
      n,
      status: response.status,
      errorCode,
    });
    return response;
  };
}
