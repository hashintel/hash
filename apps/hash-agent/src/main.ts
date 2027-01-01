/**
 * `yarn workspace @apps/hash-agent start`: the HASH agent server process.
 *
 * It reads, before it listens:
 *
 * - `HASH_AGENT_HOST` (`127.0.0.1`) and `PORT` (4324): where it listens; port 0 picks a free one.
 * - `API_ORIGIN` and `HASH_AGENT_CORS_ALLOWED_ORIGINS`, both required (`hashEntryFromEnvironment`).
 * - `HASH_AGENT_MODEL`, required: a new conversation's model, `<provider>/<modelId>` from pi-ai's built-in catalog.
 *   The provider reads its own credentials (`OPENAI_API_KEY`, …) when a turn first calls it, not at startup.
 * - `HASH_AGENT_MAX_TURNS` (100): a new conversation's Pi `maxTurns`, the tool rounds one run takes at most before it
 *   ends unanswered (`turn_limit`). Stored with the conversation when it is created: a conversation keeps the value it
 *   was created with.
 * - The Postgres connection, `HASH_AGENT_POSTGRES_*` (`postgres-config.ts`): credentials that only read and write
 *   rows. Before listening it checks, reading only, that the schema is at exactly the version this build needs, and
 *   lists the conversations with unfinished work. It exits 1 without listening when the schema is at another version or
 *   anything fails.
 *
 * Once it listens it opens the listed conversations, which finishes the work a stopped server left. That assumes the
 * previous server has stopped: opening takes each conversation from it.
 *
 * Logs one JSON line on stderr per event, and on stdout `hash-agent.listening` with its URL once it listens and
 * `hash-agent.stopped` once a SIGTERM or SIGINT has closed the listener, every conversation and the pool.
 */
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import { Pool } from "pg";

import { hashEntryFromEnvironment } from "./server/hash-entry.ts";
import {
  defaultMaxTurns,
  type HashAgentServer,
  startHashAgentServer,
} from "./server/server.ts";
import {
  createPostgresPoolConfig,
  loadPostgresConfig,
} from "./storage/postgres/postgres-config.ts";
import { verifyPostgresSchema } from "./storage/postgres/postgres-migrations.ts";
import { unfinishedStorageKeys } from "./storage/postgres/postgres-unfinished-storages.ts";

const defaultHost = "127.0.0.1";
const defaultPort = 4324;

const errorText = (error: unknown) =>
  error instanceof Error ? (error.stack ?? error.message) : String(error);

const logLine = (line: Readonly<Record<string, unknown>>) => {
  process.stderr.write(`${JSON.stringify(line)}\n`);
};

/** Exit once everything written to stdout and stderr is flushed: on macOS both are asynchronous pipes. */
const exitAfterFlush = (code: number) => {
  process.stdout.write("", () => {
    process.stderr.write("", () => process.exit(code));
  });
};

const portFromEnvironment = (value: string | undefined) => {
  const port =
    value === undefined || value.trim() === "" ? defaultPort : Number(value);
  if (!Number.isSafeInteger(port) || port < 0 || port > 65_535) {
    throw new Error("PORT must be an integer between 0 and 65535.");
  }
  return port;
};

const maxTurnsFromEnvironment = (value: string | undefined) => {
  const maxTurns =
    value === undefined || value.trim() === ""
      ? defaultMaxTurns
      : Number(value);
  if (!Number.isSafeInteger(maxTurns) || maxTurns < 1) {
    throw new Error("HASH_AGENT_MAX_TURNS must be an integer of 1 or more.");
  }
  return maxTurns;
};

const modelFromEnvironment = (
  models: ReturnType<typeof builtinModels>,
  value: string | undefined,
) => {
  const separator = value?.indexOf("/") ?? -1;
  if (value === undefined || separator <= 0) {
    throw new Error("Set HASH_AGENT_MODEL to <provider>/<modelId>.");
  }
  const model = {
    provider: value.slice(0, separator),
    modelId: value.slice(separator + 1),
  };
  if (models.getModel(model.provider, model.modelId) === undefined) {
    throw new Error(`HASH_AGENT_MODEL names no known model: ${value}.`);
  }
  return model;
};

const start = async (): Promise<HashAgentServer & { readonly pool: Pool }> => {
  const entry = hashEntryFromEnvironment(process.env);
  const models = builtinModels();
  const model = modelFromEnvironment(models, process.env.HASH_AGENT_MODEL);
  const maxTurns = maxTurnsFromEnvironment(process.env.HASH_AGENT_MAX_TURNS);
  const host = process.env.HASH_AGENT_HOST?.trim() || defaultHost;
  const port = portFromEnvironment(process.env.PORT);
  const postgres = loadPostgresConfig();
  const pool = new Pool(createPostgresPoolConfig(postgres));
  // Without a listener, an idle client's error crashes the process; the pool has already dropped that client.
  pool.on("error", (error) => {
    logLine({
      level: "warn",
      event: "hash-agent.pool-error",
      error: errorText(error),
    });
  });
  try {
    const client = await pool.connect();
    let storageKeys: readonly string[];
    try {
      await verifyPostgresSchema(client, postgres.schema);
      storageKeys = await unfinishedStorageKeys(client, postgres.schema);
    } finally {
      client.release();
    }
    const server = await startHashAgentServer({
      ...entry,
      host,
      port,
      pool,
      schema: postgres.schema,
      models,
      model,
      maxTurns,
      logWarning: (message, fields) => {
        logLine({
          level: "warn",
          event: "hash-agent.session-check",
          message,
          ...fields,
        });
      },
      onReport: (storageKey, { error, ...report }) => {
        logLine({
          level: "error",
          event: "hash-agent.report",
          storageKey,
          report,
          error: errorText(error),
        });
      },
      recover: {
        storageKeys,
        onError: (storageKey, error) => {
          logLine({
            level: "error",
            event: "hash-agent.recover-failed",
            storageKey,
            error: errorText(error),
          });
        },
      },
      onServeError: (error) => {
        logLine({
          level: "error",
          event: "hash-agent.serve-error",
          error: errorText(error),
        });
      },
    });
    return { ...server, pool };
  } catch (error) {
    await pool.end();
    throw error;
  }
};

/** Stop on SIGTERM or SIGINT: close the listener and every conversation, then end the pool. */
const serveUntilSignalled = (server: Awaited<ReturnType<typeof start>>) => {
  process.stdout.write(
    `${JSON.stringify({ event: "hash-agent.listening", url: server.url })}\n`,
  );
  let stopping = false;
  const stop = async () => {
    try {
      await server.close();
    } finally {
      await server.pool.end();
    }
  };
  const onSignal = () => {
    if (stopping) {
      return;
    }
    stopping = true;
    stop().then(
      () => {
        process.stdout.write(
          `${JSON.stringify({ event: "hash-agent.stopped" })}\n`,
        );
        exitAfterFlush(0);
      },
      (error: unknown) => {
        logLine({
          level: "error",
          event: "hash-agent.stop-failed",
          error: errorText(error),
        });
        exitAfterFlush(1);
      },
    );
  };
  // `on`, not `once`: a second signal (a wrapper forwarding the one its group got) must not kill a clean stop.
  process.on("SIGTERM", onSignal);
  process.on("SIGINT", onSignal);
};

try {
  serveUntilSignalled(await start());
} catch (error) {
  logLine({
    level: "error",
    event: "hash-agent.start-failed",
    error: errorText(error),
  });
  exitAfterFlush(1);
}
