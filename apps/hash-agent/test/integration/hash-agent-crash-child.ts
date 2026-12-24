import { builtinModels } from "@earendil-works/pi-ai/providers/all";
/**
 * A HASH agent server in its own process, for a test that loses its writer for real: the real server over a scripted
 * provider and the test's database, whose pool stops at the first statement whose parameters contain the marker it is
 * given, telling its parent `held` on stdout, and never sends it. The parent then kills the process, so the storage
 * transaction that statement belonged to is never committed and the writer is gone, as in a crash.
 *
 * Reads `HASH_AGENT_CRASH_CHILD`, JSON: `{ pool, schema, apiOrigin, allowedOrigin, marker, call }`, where `call` is the
 * one tool call its provider's first response makes, `{ name, arguments }`. Every later response waits forever.
 * Prints `{"url": …}` once listening.
 */
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { Pool, type PoolClient, type PoolConfig } from "pg";

import { startHashAgentServer } from "../../src/server/server.ts";

import type { JsonObject } from "@earendil-works/pi-durable";

type ChildOptions = {
  readonly pool: PoolConfig;
  readonly schema: string;
  readonly apiOrigin: string;
  readonly allowedOrigin: string;
  readonly marker: string;
  readonly call: {
    readonly name: string;
    readonly arguments: JsonObject;
  };
};

const options = JSON.parse(
  process.env.HASH_AGENT_CRASH_CHILD ?? "",
) as ChildOptions;

const faux = fauxProvider();
faux.setResponses([
  fauxAssistantMessage(
    [fauxToolCall(options.call.name, options.call.arguments)],
    { stopReason: "toolUse" },
  ),
  ...Array.from({ length: 10 }, () => () => new Promise<never>(() => {})),
]);
const models = builtinModels();
models.setProvider(faux.provider);

const pool = new Pool(options.pool);
pool.on("error", () => {});
const stopping = (client: PoolClient) =>
  new Proxy(client, {
    get: (target, property) => {
      if (property === "query") {
        return (...args: unknown[]) => {
          if (JSON.stringify(args[1] ?? null).includes(options.marker)) {
            process.stdout.write("held\n");
            return new Promise<never>(() => {});
          }
          return (target.query as (...queryArgs: unknown[]) => unknown)(
            ...args,
          );
        };
      }
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === "function"
        ? (value as (...args: unknown[]) => unknown).bind(target)
        : value;
    },
  });
const stoppingPool = new Proxy(pool, {
  get: (target, property) => {
    if (property === "connect") {
      return async () => stopping(await target.connect());
    }
    const value: unknown = Reflect.get(target, property, target);
    return typeof value === "function"
      ? (value as (...args: unknown[]) => unknown).bind(target)
      : value;
  },
}) as Pool;

const server = await startHashAgentServer({
  apiOrigin: options.apiOrigin,
  allowedOrigins: [options.allowedOrigin],
  host: "127.0.0.1",
  port: 0,
  pool: stoppingPool,
  schema: options.schema,
  models,
  model: { provider: faux.provider.id, modelId: faux.getModel().id },
  logWarning: () => {},
  onReport: () => {},
  onServeError: (error) => {
    process.stderr.write(`${String(error)}\n`);
  },
});
process.stdout.write(`${JSON.stringify({ url: server.url })}\n`);
