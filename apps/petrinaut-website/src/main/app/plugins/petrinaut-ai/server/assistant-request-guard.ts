/**
 * What a request to one of Petrinaut AI's endpoints passes before it reaches
 * a model: the method, a rate limit for each client, the OpenAI key and a
 * JSON body.
 */

const rateLimitWindowMs = 60_000;
const rateLimitMaxRequests = 20;
const rateLimitMaxTrackedClients = 10_000;

export const jsonResponse = (body: unknown, init: ResponseInit = {}) => {
  const headers = new Headers(init.headers);
  headers.set("content-type", "application/json");
  return new Response(JSON.stringify(body), { ...init, headers });
};

/**
 * Logs a failure as one line. The context is written as JSON, so a line break
 * in a value that came with the request cannot start a log line of its own.
 */
export const logAssistantFailure = (
  reason: string,
  context: Record<string, unknown> = {},
) => {
  const written = JSON.stringify(context, (_key, value: unknown) =>
    value instanceof Error
      ? { name: value.name, message: value.message }
      : value,
  );
  // oxlint-disable-next-line no-console
  console.error("[Petrinaut AI] %s %s", reason, written);
};

/**
 * Resolve the public client IP for rate-limiting.
 *
 * Vercel's edge overwrites `x-forwarded-for` with the real client IP and
 * refuses to forward externally-set values, so the header cannot be spoofed
 * by the caller. `x-vercel-forwarded-for` carries the same value but is also
 * immune to a custom proxy placed in front of Vercel.
 *
 * See https://vercel.com/docs/edge-network/headers/request-headers
 */
const resolveClientIp = (request: Request): string | null => {
  const forwardedFor = request.headers.get("x-forwarded-for");
  if (forwardedFor) {
    const first = forwardedFor.split(",")[0]?.trim();
    if (first) {
      return first;
    }
  }
  return request.headers.get("x-vercel-forwarded-for");
};

const createRateLimit = () => {
  const buckets = new Map<string, { count: number; resetAt: number }>();

  return (clientIp: string): boolean => {
    const now = Date.now();
    const current = buckets.get(clientIp);

    if (!current || current.resetAt <= now) {
      // The bucket map only grows; on a warm function instance with many unique
      // clients it would accumulate indefinitely. When we cross the cap, drop
      // every expired bucket in one sweep before inserting the new one.
      if (buckets.size >= rateLimitMaxTrackedClients) {
        for (const [key, bucket] of buckets) {
          if (bucket.resetAt <= now) {
            buckets.delete(key);
          }
        }
        if (buckets.size >= rateLimitMaxTrackedClients) {
          // If we've somehow hit the client cap, refuse the request.
          return false;
        }
      }
      buckets.set(clientIp, { count: 1, resetAt: now + rateLimitWindowMs });
      return true;
    }

    if (current.count >= rateLimitMaxRequests) {
      return false;
    }

    current.count += 1;
    return true;
  };
};

/** A request that may reach a model, with the key to call it and its body as parsed JSON. */
export interface GuardedAssistantRequest {
  readonly apiKey: string;
  readonly body: unknown;
}

/**
 * Makes the guard of one endpoint. The guard answers with the response to
 * send where it turns a request down, and with the key and the body where the
 * request may go on. Each guard counts the requests of a client on its own.
 */
export const createAssistantRequestGuard = () => {
  const withinRateLimit = createRateLimit();

  return async (
    request: Request,
    environment: Record<string, string | undefined>,
  ): Promise<Response | GuardedAssistantRequest> => {
    if (request.method === "OPTIONS") {
      // We'll always serve this same-origin so we don't need any CORS config
      return new Response(null, { status: 204 });
    }

    if (request.method !== "POST") {
      logAssistantFailure("Rejected unsupported method", {
        method: request.method,
      });
      return jsonResponse({ error: "Method not allowed" }, { status: 405 });
    }

    const clientIp = resolveClientIp(request);
    if (environment.VERCEL_ENV === "production" && !clientIp) {
      // Vercel's edge always sets x-forwarded-for in production. If it isn't
      // present, the request reached us through an unexpected path and we have
      // no way to rate-limit it - reject conservatively rather than fail open.
      logAssistantFailure(
        "Rejected production request with no resolvable client IP",
      );
      return jsonResponse(
        { error: "Could not determine client IP" },
        { status: 400 },
      );
    }

    if (clientIp && !withinRateLimit(clientIp)) {
      logAssistantFailure("Rejected rate-limited request", { clientIp });
      return jsonResponse({ error: "Rate limit exceeded" }, { status: 429 });
    }

    const apiKey = environment.OPENAI_API_KEY;
    if (!apiKey) {
      logAssistantFailure("Missing OpenAI API key");
      return jsonResponse(
        { error: "OPENAI_API_KEY is not configured" },
        { status: 500 },
      );
    }

    try {
      return { apiKey, body: (await request.json()) as unknown };
    } catch (error) {
      logAssistantFailure("Rejected invalid JSON", { error });
      return jsonResponse({ error: "Invalid JSON" }, { status: 400 });
    }
  };
};
