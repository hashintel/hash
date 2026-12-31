/**
 * The HASH agent server's integration fixture: a disposable database migrated by the real `migrate` script with a
 * role granted only row access, a local stand-in for hash-api's GraphQL endpoint (the shared resolver itself is not
 * replaced), a controlled provider that holds each generation until the test lets it go, and clients for the server's
 * three routes (submit, abort and observe) over TCP.
 */
import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  createServer,
  type IncomingMessage,
  request as httpRequest,
  type Server,
} from "node:http";
import { fileURLToPath } from "node:url";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import {
  fauxAssistantMessage,
  type FauxContentBlock,
  fauxProvider,
  type FauxResponseFactory,
} from "@earendil-works/pi-ai/providers/faux";
import {
  AgentDoc,
  type AgentState,
  type ConversationId,
  type JsonObject,
  type Report,
  ROOT_CONVERSATION_ID,
} from "@earendil-works/pi-durable";
import { afterAll, beforeAll, expect } from "vitest";

import { conversationInstanceId } from "@hashintel/brunch-agent/server/http";

import {
  type PublicConversation,
  type PublicPart,
} from "../../src/server/public-conversation.ts";
import {
  type HashAgentServer,
  type HashAgentServerOptions,
  startHashAgentServer,
} from "../../src/server/server.ts";
import { ConversationActorDoc } from "../../src/server/shared/conversation-actor-doc.ts";
import {
  type QueuedInput,
  QueuedInputsDoc,
} from "../../src/server/shared/queued-inputs-doc.ts";
import { postgresVariables } from "../../src/storage/postgres/postgres-config.ts";
import { readPostgresSnapshot } from "../../src/storage/postgres/postgres-conversation-reads.ts";
import { openPostgresStorage } from "../../src/storage/postgres/postgres-storage.ts";
import { useTestDatabase } from "./postgres-test-database.ts";

import type { ConversationSnapshot } from "../../src/shared/conversation-reads.ts";
import type { Message } from "@earendil-works/pi-ai";
import type { Pool, PoolClient } from "pg";

export const context = BACKGROUND_CONTEXT;

/** A text row's one part; throws for any other row. */
export const textOf = (parts: readonly PublicPart[] | undefined) => {
  const part = parts?.[0];
  if (part?.type !== "text") {
    throw new Error("Not a text row.");
  }
  return part;
};
export const schema = "hash_agent";
export const pageOrigin = "http://pages.test:3000";
export const repositoryRoot = fileURLToPath(
  new URL("../../../../", import.meta.url),
);

/** Session cookies the stand-in hash-api knows, and the account web each signs in. */
const sessions = new Map([
  ["alice-session", "web-alice"],
  ["bob-session", "web-bob"],
]);
export const actorKeyOf = (session: string) => `hash:${sessions.get(session)}`;

export const setSessionWebId = (token: string, webId?: string) =>
  webId === undefined ? sessions.delete(token) : sessions.set(token, webId);

let dbFixture: ReturnType<typeof useTestDatabase> | undefined;
let hashApi: Server | undefined;
let apiOrigin = "";
let sessionChecks = 0;
/** Settles when held session checks may be answered; `undefined` while they are answered at once. */
let sessionCheckGate: Promise<void> | undefined;
let sessionCheckHeld = Promise.withResolvers<void>();

/** The status the stand-in hash-api answers session checks with; the shared resolver reads any but 200 as unavailable. */
let hashApiStatus = 200;
export const setHashApiStatus = (status: number) => {
  hashApiStatus = status;
};

/** How many session checks the stand-in hash-api has received. */
export const sessionCheckCount = () => sessionChecks;

/**
 * Holds every session check the stand-in hash-api receives from now on until `release()`; `held` settles once one is
 * held.
 */
export const holdSessionChecks = () => {
  const gate = Promise.withResolvers<void>();
  sessionCheckGate = gate.promise;
  sessionCheckHeld = Promise.withResolvers();
  return {
    held: sessionCheckHeld.promise,
    release: () => {
      sessionCheckGate = undefined;
      gate.resolve();
    },
  };
};

/** The stand-in hash-api's origin. */
export const hashApiOrigin = () => apiOrigin;

export const testDatabase = () => {
  if (dbFixture === undefined) {
    throw new Error("The test database was not created.");
  }
  return dbFixture.testDatabase();
};

export const runtimePool = () => {
  if (dbFixture === undefined) {
    throw new Error("The runtime pool was not opened.");
  }
  return dbFixture.runtimePool();
};

/**
 * The whole environment of a server process on the test's database (`src/main.ts`), listening on a free port. It names
 * no provider credential: the process finishes whatever turns the database holds unfinished, and none may be paid for.
 */
export const mainEnvironment = (): NodeJS.ProcessEnv => {
  const { host, port } = testDatabase().runtimePoolConfig();
  return {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    [postgresVariables.host]: host,
    [postgresVariables.port]: String(port),
    [postgresVariables.database]: testDatabase().name,
    [postgresVariables.user]: testDatabase().runtimeRole,
    [postgresVariables.password]: testDatabase().runtimePassword,
    API_ORIGIN: apiOrigin,
    HASH_AGENT_CORS_ALLOWED_ORIGINS: pageOrigin,
    HASH_AGENT_MODEL: "openai/gpt-6.1-sol",
    HASH_AGENT_HOST: "127.0.0.1",
    PORT: "0",
  };
};

/**
 * Creates the test file's database, migrated, and a role granted only row access, and a stand-in hash-api, before its
 * tests; drops them after.
 */
export const setUpHashAgentFixture = () => {
  dbFixture = useTestDatabase({ migrate: true, schema });
  beforeAll(async () => {
    // hash-api's `sessionAccount`, as the shared resolver asks it: the session cookie's pair alone.
    hashApi = createServer((request, response) => {
      sessionChecks += 1;
      const gate = sessionCheckGate;
      if (gate !== undefined) {
        sessionCheckHeld.resolve();
      }
      void (gate ?? Promise.resolve()).then(() => {
        const token = /ory_kratos_session=([^;]+)/u.exec(
          request.headers.cookie ?? "",
        )?.[1];
        const webId = token === undefined ? undefined : sessions.get(token);
        request.resume();
        response.writeHead(hashApiStatus, {
          "Content-Type": "application/json",
        });
        response.end(
          JSON.stringify(
            webId === undefined
              ? { errors: [{ extensions: { code: "FORBIDDEN" } }] }
              : {
                  data: {
                    sessionAccount: { webId, accountSignupComplete: true },
                  },
                },
          ),
        );
      });
    });
    hashApi.listen(0, "127.0.0.1");
    await once(hashApi, "listening");
    const address = hashApi.address();
    if (address === null || typeof address === "string") {
      throw new Error("The stand-in hash-api has no port.");
    }
    apiOrigin = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    hashApi?.closeAllConnections();
    await new Promise((resolve) => {
      if (hashApi === undefined) {
        resolve(undefined);
      } else {
        hashApi.close(resolve);
      }
    });
  });
};

/**
 * A provider whose every generation waits for `release()`, or for its request to be aborted; with `ignoresAbort`, for
 * `release()` alone, as a provider that ignores its cancellation until then.
 */
export const heldProvider = ({ ignoresAbort = false } = {}) => {
  const faux = fauxProvider();
  let release: () => void = () => {};
  let gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started = 0;
  const held: FauxResponseFactory = async (_context, options) => {
    started += 1;
    await Promise.race([
      gate,
      ...(ignoresAbort
        ? []
        : [
            new Promise((resolve) => {
              options?.signal?.addEventListener("abort", resolve, {
                once: true,
              });
            }),
          ]),
    ]);
    return fauxAssistantMessage("Answered.");
  };
  faux.setResponses(Array.from({ length: 100 }, () => held));
  const models = builtinModels();
  models.setProvider(faux.provider);
  return {
    models,
    model: { provider: faux.provider.id, modelId: faux.getModel().id },
    get started() {
      return started;
    },
    release: () => {
      release();
      gate = new Promise<void>((resolve) => {
        release = resolve;
      });
    },
  };
};

export const provider = heldProvider();
export const reports: { storageKey: string; report: Report }[] = [];
export const serveErrors: unknown[] = [];

export const startServer = (
  {
    models,
    model,
  }: Pick<ReturnType<typeof heldProvider>, "models" | "model"> = provider,
  options: Partial<
    Pick<
      HashAgentServerOptions,
      | "pool"
      | "observeHeartbeatMs"
      | "idleSweepMs"
      | "maxTurns"
      | "sendBudgetClock"
      | "recover"
    >
  > = {},
) =>
  startHashAgentServer({
    apiOrigin,
    allowedOrigins: [pageOrigin],
    host: "127.0.0.1",
    port: 0,
    pool: runtimePool(),
    schema,
    models,
    model,
    logWarning: () => {},
    onReport: (storageKey, report) => {
      reports.push({ storageKey, report });
    },
    onServeError: (error) => {
      serveErrors.push(error);
    },
    ...options,
  });

/** A send-budget clock whose every reading opens a new minute, for tests that send more than one minute admits. */
export const minuteEachSend = () => {
  let now = 0;
  return () => {
    now += 60_000;
    return now;
  };
};

export type SubmitRequest = {
  readonly session?: string;
  readonly conversationId: string;
  readonly webId?: string;
  readonly body?: unknown;
  readonly origin?: string;
  readonly contentType?: string;
  /** Sent as the body as it is, instead of `body` as JSON. */
  readonly rawBody?: Uint8Array<ArrayBuffer>;
  /** The path's conversation ID segment as it is, instead of `conversationId` encoded. */
  readonly rawConversationId?: string;
};

export const submit = async (
  server: HashAgentServer,
  {
    session,
    conversationId,
    webId,
    body,
    origin = pageOrigin,
    contentType = "application/json",
    rawBody,
    rawConversationId,
  }: SubmitRequest,
) => {
  const response = await fetch(
    `${server.url}/conversations/${rawConversationId ?? encodeURIComponent(conversationId)}/submit`,
    {
      method: "POST",
      headers: {
        origin,
        "content-type": contentType,
        ...(session === undefined
          ? {}
          : { cookie: `other=1; ory_kratos_session=${session}` }),
        ...(webId === undefined ? {} : { "x-hash-web-id": webId }),
      },
      body: rawBody ?? JSON.stringify(body),
    },
  );
  return {
    status: response.status,
    headers: response.headers,
    body: (await response.json()) as Record<string, unknown>,
  };
};

export type AbortRequest = Omit<SubmitRequest, "rawConversationId">;

/** A `POST /conversations/:id/abort`, its body `{}` unless `body` or `rawBody` says otherwise. */
export const abort = async (
  server: HashAgentServer,
  {
    session,
    conversationId,
    webId,
    body = {},
    origin = pageOrigin,
    contentType = "application/json",
    rawBody,
  }: AbortRequest,
) => {
  const response = await fetch(
    `${server.url}/conversations/${encodeURIComponent(conversationId)}/abort`,
    {
      method: "POST",
      headers: {
        origin,
        "content-type": contentType,
        ...(session === undefined
          ? {}
          : { cookie: `ory_kratos_session=${session}` }),
        ...(webId === undefined ? {} : { "x-hash-web-id": webId }),
      },
      body: rawBody ?? JSON.stringify(body),
    },
  );
  return {
    status: response.status,
    headers: response.headers,
    body: (await response.json()) as Record<string, unknown>,
  };
};

/** A storage's commit sequence and owner token, or `undefined` without a storage: what a write or a claim changes. */
export const storageState = async (key: string) =>
  (
    await runtimePool().query<{ owner_token: string; next_seq: string }>(
      `SELECT owner_token, next_seq FROM "${schema}".storages WHERE storage_key = $1`,
      [key],
    )
  ).rows[0];

/** The stored tasks of `key`, by ID: their status and abort mark. */
export const storedTasks = async (key: string) =>
  (
    await runtimePool().query<{
      id: string;
      status: string;
      abort_requested: boolean;
    }>(
      `SELECT t.id, t.status, t.abort_requested FROM "${schema}".tasks t
        JOIN "${schema}".storages USING (storage_id)
        WHERE storage_key = $1 ORDER BY t.id`,
      [key],
    )
  ).rows;

/** A submit over Node's own client, which can repeat a header as separate lines; its status. */
export const rawSubmit = async (
  server: HashAgentServer,
  {
    path,
    headers,
    body,
  }: {
    readonly path: string;
    readonly headers: Record<string, string | string[]>;
    readonly body: string;
  },
) => {
  const outgoing = httpRequest(`${server.url}${path}`, {
    method: "POST",
    headers,
  });
  outgoing.end(body);
  const [incoming] = (await once(outgoing, "response")) as [
    import("node:http").IncomingMessage,
  ];
  incoming.resume();
  await once(incoming, "end");
  return incoming.statusCode;
};

export const send = (
  clientDeliveryKey: string,
  text = `Text of ${clientDeliveryKey}`,
) => ({
  clientDeliveryKey,
  input: { text },
});

export const storageRow = async (key: string) =>
  (
    await runtimePool().query<{ owner_token: string }>(
      `SELECT owner_token FROM "${schema}".storages WHERE storage_key = $1`,
      [key],
    )
  ).rows[0];

export const submissionCount = async (key: string, requestId?: string) =>
  Number(
    (
      await runtimePool().query<{ count: string }>(
        `SELECT count(*) FROM "${schema}".submissions s
          JOIN "${schema}".storages USING (storage_id)
          WHERE storage_key = $1 AND ($2::text IS NULL OR request_id = $2)`,
        [key, requestId ?? null],
      )
    ).rows[0]?.count,
  );

export const documentCount = async (key: string, kind: string) =>
  Number(
    (
      await runtimePool().query<{ count: string }>(
        `SELECT count(*) FROM "${schema}".documents d
          JOIN "${schema}".storages USING (storage_id)
          WHERE storage_key = $1 AND d.kind = $2`,
        [key, kind],
      )
    ).rows[0]?.count,
  );

/** The stored documents of `key`'s root conversation, read from a read-only snapshot that claims nothing. */
export const storedDocuments = async (key: string) => {
  const result = await readPostgresSnapshot(
    { pool: runtimePool(), schema, key },
    async (snapshot) => {
      const root = await snapshot.conversation(ROOT_CONVERSATION_ID);
      if (root === undefined) {
        return { root: false as const };
      }
      const doc = async <T>(kind: string) =>
        (
          await snapshot.document({
            kind,
            scope: { kind: "conversation", conversationId: root.id },
          })
        )?.value as T | undefined;
      const agent = await doc<AgentState>(AgentDoc.definition.kind);
      return {
        root: true as const,
        actor: await doc<{ actorKey: string | null; webId: string | null }>(
          ConversationActorDoc.definition.kind,
        ),
        queued: await doc<{ inputs: QueuedInput[] }>(
          QueuedInputsDoc.definition.kind,
        ),
        agent: Array.isArray(agent?.extensions) ? agent.extensions : [],
      };
    },
  );
  return result.kind === "absent" ? undefined : result.value;
};

/**
 * What `read` reads of `key`'s root conversation, from one read-only repeatable-read snapshot that claims nothing.
 */
export const readStored = async <T>(
  key: string,
  read: (snapshot: ConversationSnapshot, rootId: ConversationId) => Promise<T>,
) => {
  const result = await readPostgresSnapshot(
    { pool: runtimePool(), schema, key },
    async (snapshot) => {
      const root = await snapshot.conversation(ROOT_CONVERSATION_ID);
      if (root === undefined) {
        throw new Error(`No root conversation for ${key}.`);
      }
      return read(snapshot, root.id);
    },
  );
  if (result.kind === "absent") {
    throw new Error(`No storage for ${key}.`);
  }
  return result.value;
};

/** A snapshot read's first statement, which fixes its snapshot. */
export const snapshotStart = "SELECT storage_id, owner_token, next_seq FROM";

/**
 * The runtime pool, recording each checkout's statements and counting snapshot reads, except that once `hold(after)` is
 * called the next statement containing `after` (by default a snapshot read's first) holds its transaction open once it
 * returns, until `release()`. A statement sent through the pool itself, outside a checkout, is held the same way, but
 * neither recorded nor counted.
 */
export const gatedPool = () => {
  const pool = runtimePool();
  let armed: string | undefined;
  /** Text the armed statement's parameters must contain, as JSON, when set. */
  let armedParameters: string | undefined;
  const matches = (text: string, args: readonly unknown[]) =>
    armed !== undefined &&
    text.includes(armed) &&
    (armedParameters === undefined ||
      JSON.stringify(args[1] ?? null).includes(armedParameters));
  let checkouts = 0;
  const statements: {
    readonly checkout: number;
    readonly text: string;
    /** The UTF-8 bytes of the rows it returned, as JSON: what the statement transferred, give or take its framing. */
    rowBytes: number;
    rowCount: number;
  }[] = [];
  /** Statements sent on each checkout and not yet answered, and the most each checkout ever had at once. */
  const inFlight = new Map<number, number>();
  const mostInFlight = new Map<number, number>();
  let held = Promise.withResolvers<number>();
  let gate = Promise.withResolvers<void>();
  const wrap = (client: PoolClient, checkout: number) =>
    new Proxy(client, {
      get: (target, property) => {
        if (property === "query") {
          return async (...args: Parameters<PoolClient["query"]>) => {
            const [statement] = args;
            const text =
              (typeof statement === "string"
                ? statement
                : (statement as { text?: string }).text) ?? "";
            const sentStatement = { checkout, text, rowBytes: 0, rowCount: 0 };
            statements.push(sentStatement);
            const sent = (inFlight.get(checkout) ?? 0) + 1;
            inFlight.set(checkout, sent);
            mostInFlight.set(
              checkout,
              Math.max(mostInFlight.get(checkout) ?? 0, sent),
            );
            let result: unknown;
            try {
              result = await (
                target.query as (...queryArgs: unknown[]) => Promise<unknown>
              )(...args);
            } finally {
              inFlight.set(checkout, (inFlight.get(checkout) ?? 1) - 1);
            }
            const rows = (result as { rows?: unknown[] } | undefined)?.rows;
            if (Array.isArray(rows)) {
              sentStatement.rowCount = rows.length;
              sentStatement.rowBytes = Buffer.byteLength(JSON.stringify(rows));
            }
            if (matches(text, args)) {
              armed = undefined;
              held.resolve(checkout);
              await gate.promise;
            }
            return result;
          };
        }
        const value: unknown = Reflect.get(target, property, target);
        return typeof value === "function"
          ? (value as (...args: unknown[]) => unknown).bind(target)
          : value;
      },
    });
  const gated = new Proxy(pool, {
    get: (target, property) => {
      if (property === "query") {
        return async (...args: unknown[]) => {
          const [statement] = args;
          const text =
            (typeof statement === "string"
              ? statement
              : (statement as { text?: string }).text) ?? "";
          const result = await (
            target.query as (...queryArgs: unknown[]) => Promise<unknown>
          )(...args);
          if (matches(text, args)) {
            armed = undefined;
            held.resolve(0);
            await gate.promise;
          }
          return result;
        };
      }
      if (property === "connect") {
        return async () => {
          const client = await target.connect();
          checkouts += 1;
          return wrap(client, checkouts);
        };
      }
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === "function"
        ? (value as (...args: unknown[]) => unknown).bind(target)
        : value;
    },
  }) as Pool;
  return {
    pool: gated,
    /**
     * Holds the next statement containing `after` (and, given `parameters`, whose parameters as JSON contain it);
     * settles, with its checkout's number, once it holds.
     */
    hold: (after = snapshotStart, parameters?: string) => {
      armed = after;
      armedParameters = parameters;
      held = Promise.withResolvers();
      gate = Promise.withResolvers();
      return held.promise;
    },
    release: () => {
      gate.resolve();
    },
    /** How many snapshot reads (or statements matching `matching`) have begun. */
    reads: (matching = snapshotStart) =>
      statements.filter(({ text }) => text.includes(matching)).length,
    /** The most statements one snapshot read's checkout had sent and not yet had answered at once. */
    mostInFlightOnReads: () =>
      Math.max(
        0,
        ...[...mostInFlight].flatMap(([checkout, most]) =>
          statements.some(
            (statement) =>
              statement.checkout === checkout &&
              statement.text.includes(snapshotStart),
          )
            ? [most]
            : [],
        ),
      ),
    /** The statements of the latest snapshot read, in order, with what each returned. */
    lastRead: () => {
      const checkout = statements.findLast((statement) =>
        statement.text.includes(snapshotStart),
      )?.checkout;
      return statements
        .filter((statement) => statement.checkout === checkout)
        .map(({ text, rowBytes, rowCount }) => ({ text, rowBytes, rowCount }));
    },
    /** What each statement of the snapshot read on `checkout` returned to Node, its lookup of the storage left out. */
    returnedOn: (checkout: number) =>
      statements
        .filter(
          (statement) =>
            statement.checkout === checkout &&
            !statement.text.includes(snapshotStart),
        )
        .map(({ text, rowBytes, rowCount }) => ({ text, rowBytes, rowCount })),
    /** The rows each statement containing `matching` returned, in order. */
    rowCounts: (matching: string) =>
      statements.flatMap((s) => (s.text.includes(matching) ? s.rowCount : [])),
    /** How many statements have begun, on any checkout. */
    statementCount: () => statements.length,
    /** The statements begun on `checkout`, in order. */
    statementsOf: (checkout: number) =>
      statements
        .filter((statement) => statement.checkout === checkout)
        .map(({ text }) => text),
  };
};

export const waitFor = async (condition: () => boolean | Promise<boolean>) => {
  // oxlint-disable-next-line eslint/no-await-in-loop -- Polls a condition the server reaches asynchronously.
  for (let attempt = 0; attempt < 200 && !(await condition()); attempt += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- Polls a condition the server reaches asynchronously.
    await new Promise((resolve) => {
      setTimeout(resolve, 25);
    });
  }
  expect(await condition()).toBe(true);
};

export const poolIsIdle = () =>
  runtimePool().waitingCount === 0 &&
  runtimePool().idleCount === runtimePool().totalCount;

/**
 * Sends `request` until `answered` holds of its answer (by default, until it is answered other than 503), releasing a
 * held generation before each try; the last answer.
 */
export const submitReleasing = async (
  server: HashAgentServer,
  request: SubmitRequest,
  answered: (response: Awaited<ReturnType<typeof submit>>) => boolean = ({
    status,
  }) => status !== 503,
) => {
  let response = await submit(server, request);
  for (let attempt = 0; attempt < 100 && !answered(response); attempt += 1) {
    provider.release();
    // oxlint-disable-next-line eslint/no-await-in-loop -- Paces the poll.
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
    // oxlint-disable-next-line eslint/no-await-in-loop -- Polls until the conversation reaches the state.
    response = await submit(server, request);
  }
  return response;
};
export type ObserveRequest = {
  readonly session?: string;
  readonly conversationId: string;
  readonly webId?: string;
  readonly origin?: string;
};

/** One frame an observation received: as sent, its size, and the record it holds. */
export type ObservedFrame = {
  readonly frame: string;
  readonly bytes: number;
  readonly record: PublicConversation;
};

/** An observe request's answer: its refusal, or the stream as it arrives. */
export type Observation = {
  readonly status: number;
  readonly headers: IncomingMessage["headers"];
  /** A refusal's JSON body; `undefined` for a stream. */
  readonly body: unknown;
  /** Every byte received, in order. */
  readonly received: () => string;
  /** Every frame received so far, in order. */
  readonly frames: readonly ObservedFrame[];
  /** How many heartbeat comments were received so far. */
  readonly heartbeats: () => number;
  /** Settles once the server ended the stream or the connection closed. */
  readonly ended: Promise<void>;
  readonly isEnded: () => boolean;
  /** The first frame received from now on (or already, at `from`) that `shows` holds of. */
  frameWhen(
    shows: (record: PublicConversation) => boolean,
    from?: number,
  ): Promise<ObservedFrame>;
  /** Stops reading the connection, so the server's writes back up. */
  pause(): void;
  resume(): void;
  /** Leaves the stream: closes the connection. */
  leave(): void;
};

/** A `GET /conversations/:id/observe` over its own TCP connection. */
export const observe = async (
  server: HashAgentServer,
  { session, conversationId, webId, origin = pageOrigin }: ObserveRequest,
): Promise<Observation> => {
  const outgoing = httpRequest(
    `${server.url}/conversations/${encodeURIComponent(conversationId)}/observe`,
    {
      method: "GET",
      agent: false,
      headers: {
        origin,
        ...(session === undefined
          ? {}
          : { cookie: `ory_kratos_session=${session}` }),
        ...(webId === undefined ? {} : { "x-hash-web-id": webId }),
      },
    },
  );
  outgoing.end();
  const [incoming] = (await once(outgoing, "response")) as [IncomingMessage];
  incoming.setEncoding("utf8");
  let received = "";
  let pending = "";
  let heartbeats = 0;
  let isEnded = false;
  const frames: ObservedFrame[] = [];
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) {
      listener();
    }
  };
  const ended = new Promise<void>((resolve) => {
    const end = () => {
      isEnded = true;
      resolve();
      notify();
    };
    incoming.once("end", end);
    incoming.once("close", end);
    incoming.once("error", end);
  });
  incoming.on("data", (chunk: string) => {
    received += chunk;
    pending += chunk;
    for (
      let boundary = pending.indexOf("\n\n");
      boundary !== -1;
      boundary = pending.indexOf("\n\n")
    ) {
      const event = pending.slice(0, boundary);
      pending = pending.slice(boundary + 2);
      if (event.startsWith("data: ")) {
        const frame = `${event}\n\n`;
        frames.push({
          frame,
          bytes: Buffer.byteLength(frame),
          record: JSON.parse(
            event.slice("data: ".length),
          ) as PublicConversation,
        });
      } else if (event.startsWith(":")) {
        heartbeats += 1;
      } else {
        throw new Error(`Not an SSE frame: ${event.slice(0, 80)}`);
      }
    }
    notify();
  });

  const status = incoming.statusCode ?? 0;
  if (status !== 200) {
    await ended;
    return {
      status,
      headers: incoming.headers,
      body: received === "" ? undefined : (JSON.parse(received) as unknown),
      received: () => received,
      frames,
      heartbeats: () => heartbeats,
      ended,
      isEnded: () => isEnded,
      frameWhen: () => Promise.reject(new Error(`Refused ${status}.`)),
      pause: () => {},
      resume: () => {},
      leave: () => {},
    };
  }

  return {
    status,
    headers: incoming.headers,
    body: undefined,
    received: () => received,
    frames,
    heartbeats: () => heartbeats,
    ended,
    isEnded: () => isEnded,
    frameWhen: (shows, from = Math.max(frames.length - 1, 0)) =>
      new Promise<ObservedFrame>((resolve, reject) => {
        let checked = from;
        const timer = setTimeout(() => {
          listeners.delete(check);
          reject(new Error("No frame showed the state in time."));
        }, 20_000);
        const check = () => {
          for (; checked < frames.length; checked += 1) {
            const shown = frames[checked];
            if (shown !== undefined && shows(shown.record)) {
              clearTimeout(timer);
              listeners.delete(check);
              resolve(shown);
              return;
            }
          }
          if (isEnded) {
            clearTimeout(timer);
            listeners.delete(check);
            reject(
              new Error("The stream ended before a frame showed the state."),
            );
          }
        };
        listeners.add(check);
        check();
      }),
    pause: () => {
      incoming.pause();
    },
    resume: () => {
      incoming.resume();
    },
    leave: () => {
      outgoing.destroy();
    },
  };
};

/** The first frame a new observation receives, the conversation as stored now; then the observation is left. */
export const observedFrame = async (
  server: HashAgentServer,
  request: ObserveRequest,
) => {
  const observation = await observe(server, request);
  if (observation.status !== 200) {
    throw new Error(`The observation was refused ${observation.status}.`);
  }
  const shown = await observation.frameWhen(() => true, 0);
  observation.leave();
  await observation.ended;
  return shown;
};

export const aliceIn = (conversationId: string, webId = "web-alice") => ({
  session: "alice-session",
  conversationId,
  webId,
});

export const keyOf = (conversationId: string, session = "alice-session") =>
  conversationInstanceId({
    actorKey: actorKeyOf(session),
    conversationId,
  });

export const settled = (response: Awaited<ReturnType<typeof submit>>) =>
  response.status === 200 &&
  (response.body as { settlement?: unknown }).settlement !== undefined;

/** Start a server, run `fn`, deterministically release provider & close server, and assert idle pool + zero errors. */
export const withServer = async <T>(
  fn: (server: HashAgentServer) => Promise<T>,
  options: Parameters<typeof startServer>[1] & {
    readonly provider?: Parameters<typeof startServer>[0] & {
      readonly unblock?: () => void;
      readonly release?: () => void;
    };
    readonly checkIdle?: boolean;
  } = {},
): Promise<T> => {
  const {
    provider: chosen = provider,
    checkIdle = true,
    ...serverOptions
  } = options;
  const server = await startServer(chosen, serverOptions);
  let result: T;
  try {
    result = await fn(server);
  } finally {
    if ("unblock" in chosen && typeof chosen.unblock === "function") {
      chosen.unblock();
    } else if ("release" in chosen && typeof chosen.release === "function") {
      chosen.release();
    }
    await server.close();
  }
  expect(server.observing).toBe(0);
  if (checkIdle) {
    expect(poolIsIdle()).toBe(true);
  }
  expect(serveErrors).toEqual([]);
  return result;
};

/** Another process claims `key`'s storage: this server's writer of it is stale from now on. */
export const claimElsewhere = async (key: string) => {
  await (
    await openPostgresStorage({ pool: runtimePool(), schema, key })
  ).close(context);
};

/** `request`'s frame once `count` sends have settled (when given) and the conversation is idle, polled. */
export const settledFrame = async (
  server: HashAgentServer,
  request: Parameters<typeof observedFrame>[1],
  count?: number,
) => {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- Polls until the sends settle.
    const observed = await observedFrame(server, request);
    if (
      observed.record.state === "idle" &&
      (count === undefined || observed.record.settlements.length === count)
    ) {
      return observed;
    }
    // oxlint-disable-next-line eslint/no-await-in-loop -- Paces the poll.
    await new Promise((resolve) => {
      setTimeout(resolve, 25);
    });
  }
  throw new Error(`${count ?? "Conversation"} never settled.`);
};

/**
 * Seeds `count` aborted/withdrawn sends in batches of 8 against a held `scripted` provider, returning their submission
 * IDs in admission order.
 */
export const seedAbortedSends = async (
  server: HashAgentServer,
  request: ReturnType<typeof aliceIn>,
  scripted: ReturnType<typeof scriptedProvider>,
  count: number,
  prefix: string,
) => {
  const ids: string[] = [];
  for (let offset = 0; offset < count; offset += 8) {
    const size = Math.min(8, count - offset);
    const waitingBefore = scripted.waiting;
    // oxlint-disable-next-line eslint/no-await-in-loop -- Sequential abort batches.
    const placed = await submit(server, {
      ...request,
      body: send(`${prefix}-${offset}`, `${prefix}-${offset}`),
    });
    expect(placed.status).toBe(200);
    ids.push(String(placed.body.submissionId));
    // oxlint-disable-next-line eslint/no-await-in-loop -- Wait for placed send to reach held generation.
    await waitFor(() => scripted.waiting > waitingBefore);
    // oxlint-disable-next-line eslint/no-await-in-loop -- Queue remaining sends in batch.
    const queued = await Promise.all(
      Array.from({ length: size - 1 }, (_unused, index) =>
        submit(server, {
          ...request,
          body: send(
            `${prefix}-${offset + index + 1}`,
            `${prefix}-${offset + index + 1}`,
          ),
        }),
      ),
    );
    for (const item of queued) {
      expect(item.status).toBe(200);
      ids.push(String(item.body.submissionId));
    }
    // oxlint-disable-next-line eslint/no-await-in-loop -- Abort batch and release held generation.
    expect((await abort(server, request)).status).toBe(200);
    // oxlint-disable-next-line eslint/no-await-in-loop -- Release the held generation so the abort settles.
    await scripted.release();
    // oxlint-disable-next-line eslint/no-await-in-loop -- Wait for batch to settle idle.
    await settledFrame(server, request);
  }
  return ids;
};

/** A provider answering each request with the next scripted step, once its gate (if it has one) opens. */
export const scriptedProvider = (contextWindow?: number) => {
  const faux = fauxProvider(
    contextWindow === undefined
      ? {}
      : { models: [{ id: "scripted-wide", contextWindow }] },
  );
  const models = builtinModels();
  models.setProvider(faux.provider);
  const requests: Message[][] = [];
  const gates: PromiseWithResolvers<void>[] = [];
  let unblocked = false;
  const step =
    (
      reply:
        | FauxContentBlock[]
        | string
        | ((messages: readonly Message[]) => FauxContentBlock[] | string),
      options: { readonly held?: boolean; readonly tools?: boolean } = {},
    ): FauxResponseFactory =>
    async (ctx) => {
      const messages = structuredClone(ctx.messages);
      requests.push(messages);
      if (options.held === true && !unblocked) {
        const gate = Promise.withResolvers<void>();
        gates.push(gate);
        await gate.promise;
      }
      return fauxAssistantMessage(
        typeof reply === "function" ? reply(messages) : reply,
        { stopReason: options.tools === true ? "toolUse" : "stop" },
      );
    };
  return {
    models,
    model: { provider: faux.provider.id, modelId: faux.getModel().id },
    requests,
    script: (steps: FauxResponseFactory[]) => {
      faux.setResponses(steps);
    },
    step,
    release: async () => {
      await waitFor(() => gates.length > 0);
      gates.shift()?.resolve();
    },
    unblock: () => {
      unblocked = true;
      for (const gate of gates.splice(0)) {
        gate.resolve();
      }
    },
    get waiting() {
      return gates.length;
    },
  };
};

/** The tool results of one request's messages, their text parsed as JSON where it is. */
export const toolResultsOf = (messages: readonly Message[] | undefined) =>
  (messages ?? []).flatMap((message) => {
    if (message.role !== "toolResult") {
      return [];
    }
    const text = message.content
      .flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join("");
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = undefined;
    }
    return [
      { toolName: message.toolName, isError: message.isError, text, parsed },
    ];
  });

/** The system sections in force after `messages`, by name: a later value replaces one, and `null` removes it. */
export const replaySectionsOf = (
  messages:
    | readonly { readonly role: string; readonly sections?: unknown }[]
    | undefined,
) => {
  const shown = new Map<string, string>();
  for (const { role, sections } of messages ?? []) {
    if (role !== "system" || typeof sections !== "object" || !sections)
      continue;
    for (const [key, value] of Object.entries(
      sections as Record<string, string | null>,
    )) {
      if (value === null) shown.delete(key);
      else shown.set(key, value);
    }
  }
  return shown;
};

/** The names of the tools offered to the model after `messages`, sorted. */
export const offeredToolsOf = (messages: readonly Message[] | undefined) => {
  const offered = new Set<string>();
  for (const message of messages ?? []) {
    if (message.role === "system") {
      for (const { name } of message.toolsRemoved ?? []) offered.delete(name);
      for (const { name } of message.toolsAdded ?? []) offered.add(name);
    }
  }
  return [...offered].toSorted();
};

export const toolRows = (record: PublicConversation) =>
  record.messages.filter(({ id }) => id.startsWith("tool:"));

/** Text that escapes to six bytes a code unit in JSON: `count` code units take `6 * count` bytes. */
export const escaped = (count: number, code = 1) =>
  String.fromCharCode(code).repeat(count);

/** The checkpoint phase of each of `storageKey`'s tool tasks, and whether it ended, by task ID. */
export const storedToolTasks = async (storageKey: string) =>
  (
    await runtimePool().query<{ id: string; status: string; record: string }>(
      `SELECT t.id, t.status, t.record FROM "${schema}".tasks t JOIN "${schema}".storages USING (storage_id)
        WHERE storage_key = $1 AND t.kind = 'pi.tool' ORDER BY t.id`,
      [storageKey],
    )
  ).rows.map(({ id, status, record }) => ({
    id: Number(id),
    status,
    phase: (
      JSON.parse(record) as { state: { checkpoint?: { phase?: string } } }
    ).state.checkpoint?.phase,
  }));

/**
 * Runs a server in its own process until its pool reaches a statement whose parameters contain `marker`, as the
 * provider's first response makes `call`; then kills it there.
 */
export const crashAt = async (
  conversationId: string,
  marker: string,
  call: { readonly name: string; readonly arguments: JsonObject },
) => {
  const child = spawn(
    process.execPath,
    [
      "--experimental-strip-types",
      "--disable-warning=ExperimentalWarning",
      fileURLToPath(new URL("hash-agent-crash-child.ts", import.meta.url)),
    ],
    {
      cwd: fileURLToPath(new URL("../..", import.meta.url)),
      env: {
        ...process.env,
        HASH_AGENT_CRASH_CHILD: JSON.stringify({
          pool: testDatabase().runtimePoolConfig(),
          schema,
          apiOrigin: hashApiOrigin(),
          allowedOrigin: pageOrigin,
          marker,
          call,
        }),
      },
    },
  );
  const exited = once(child, "exit");
  let killed = false;
  let stdout = "";
  let stderr = "";
  child.stderr.on("data", (chunk: Buffer) => {
    stderr += chunk.toString();
  });
  child.stdout.on("data", (chunk: Buffer) => {
    stdout += chunk.toString();
  });
  try {
    try {
      await waitFor(() => stdout.includes('{"url"'));
    } catch (error) {
      throw new Error(`The child server did not start: ${stderr}`, {
        cause: error,
      });
    }
    const { url } = JSON.parse(stdout.split("\n")[0] ?? "") as {
      url: string;
    };
    const childServer = { url } as HashAgentServer;
    expect(
      (
        await submit(childServer, {
          ...aliceIn(conversationId),
          body: send("first"),
        })
      ).status,
    ).toBe(200);
    await waitFor(() => stdout.includes("held"));
  } finally {
    killed = child.kill("SIGKILL");
    await exited;
  }
  expect(killed).toBe(true);
};
