import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer as createHttp2Server } from "node:http2";
import { createServer as createNetServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";

import { afterEach, expect, test } from "vitest";

import { stopServiceGroups } from "../../evals/persona/launch.ts";
import { brunchEnv } from "../../src/env.ts";

const repoRoot = join(import.meta.dirname, "../../../..");

const freePort = async (): Promise<number> => {
  const server = createNetServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, "close");
  return port;
};

/**
 * An OTLP/gRPC collector that accepts every export and records which service
 * each one was sent to. An empty message is a valid export response.
 */
const startCollector = async () => {
  const exports: string[] = [];
  const server = createHttp2Server();
  server.on("stream", (stream, headers) => {
    exports.push(String(headers[":path"]));
    stream.on("data", () => undefined);
    stream.on("end", () => {
      stream.respond(
        { ":status": 200, "content-type": "application/grpc" },
        { waitForTrailers: true },
      );
      stream.on("wantTrailers", () =>
        stream.sendTrailers({ "grpc-status": "0" }),
      );
      stream.end(Buffer.from([0, 0, 0, 0, 0]));
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  return {
    endpoint: `http://127.0.0.1:${port}`,
    exports,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
};

/** Each started server's process group, killed after its test however it ends. */
const serviceGroups = new Set<number>();

afterEach(() => {
  for (const pid of serviceGroups) {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      // The group has already exited.
    }
  }
  serviceGroups.clear();
});

const responds = async (url: string) => {
  try {
    return (await fetch(url)).ok;
  } catch {
    return false;
  }
};

/**
 * Starts the chain the persona launcher starts (`yarn dev:brunch:server`, which
 * runs `yarn workspace @apps/brunch-agent dev`, which runs `vite dev`) and stops
 * it with the launcher's own stop. A preloaded witness counts the SIGTERMs each
 * process receives; a collector stands in for OpenTelemetry's. Run it with
 * `turbo run test:integration --filter @apps/brunch-agent -- test/integration/persona-service-stop.test.ts`.
 */
test("stopping the dev server the way the persona launcher does sends it one SIGTERM and lets its store close and flush", async () => {
  const directory = await mkdtemp(join(tmpdir(), "TEST-brunch-service-stop-"));
  const collector = await startCollector();
  const [chatPort, closedPort] = await Promise.all([freePort(), freePort()]);
  const witnessLog = join(directory, "sigterm.log");
  const service = spawn("yarn", ["dev:brunch:server"], {
    cwd: repoRoot,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      [brunchEnv.chatPort]: String(chatPort),
      [brunchEnv.dbKind]: "sqlite",
      [brunchEnv.devDbPath]: join(directory, "conversation.db"),
      HASH_OTLP_ENDPOINT: collector.endpoint,
      // Nothing listens here, so the HASH session check fails.
      [brunchEnv.apiOrigin]: `http://127.0.0.1:${closedPort}`,
      // Longer than the test, so only a flush sends spans and log records.
      OTEL_BSP_SCHEDULE_DELAY: "600000",
      OTEL_BLRP_SCHEDULE_DELAY: "600000",
      NODE_OPTIONS: [
        process.env.NODE_OPTIONS,
        `--import=${pathToFileURL(join(import.meta.dirname, "sigterm-witness.ts")).href}`,
      ]
        .filter(Boolean)
        .join(" "),
      SIGTERM_WITNESS_LOG: witnessLog,
    },
  });
  let output = "";
  service.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    output += chunk;
  });
  service.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    output += chunk;
  });
  const exited = once(service, "exit");
  const { pid } = service;
  if (pid === undefined) throw new Error("The dev server did not start");
  serviceGroups.add(pid);
  try {
    const health = `http://127.0.0.1:${chatPort}/health`;
    // Under the file's 60 s test timeout, so this test reports the failure.
    const deadline = Date.now() + 45_000;
    // Each check waits on the one before it.
    // eslint-disable-next-line no-await-in-loop
    while (!(await responds(health))) {
      if (service.exitCode !== null || Date.now() > deadline)
        throw new Error(`The dev server did not become ready:\n${output}`);
      // eslint-disable-next-line no-await-in-loop
      await delay(200);
    }
    // The session check's fetch leaves a span waiting, and its failure a log record.
    const identity = await fetch(
      `http://127.0.0.1:${chatPort}/agents/hash/identity`,
      { headers: { cookie: "ory_kratos_session=TEST" } },
    );
    expect(identity.status).toBe(503);
    // Metrics export on the shared setup's 30 s interval, which no setting
    // moves, so a slow start can send them before the stop.
    const exportsBeforeStop = collector.exports.filter(
      (path) => !path.includes(".metrics."),
    );

    const stopStartedAt = Date.now();
    await stopServiceGroups([pid]);
    await exited;
    const stopMs = Date.now() - stopStartedAt;

    const received = (await readFile(witnessLog, "utf8"))
      .trim()
      .split("\n")
      .map(
        (line) => JSON.parse(line) as { pid: number; argv: readonly string[] },
      );
    const signalsByProcess = Map.groupBy(received, (signal) => signal.pid);
    const server = received.filter(({ argv }) =>
      argv[0]?.endsWith("/vite/bin/vite.js"),
    );
    // The leader, the workspace's yarn and Vite: each layer forwards the
    // signal it received once, and the server receives it once.
    expect(signalsByProcess.size, output).toBe(3);
    expect(
      [...signalsByProcess.values()].map((signals) => signals.length),
    ).toEqual([1, 1, 1]);
    expect(server).toHaveLength(1);
    // The stop finished without the launcher's kill after its 10 s wait.
    expect(service.signalCode).not.toBe("SIGKILL");
    expect(stopMs).toBeLessThan(10_000);
    // No span or log record was sent before the stop; the store's close sent them.
    expect(exportsBeforeStop).toEqual([]);
    expect(new Set(collector.exports)).toEqual(
      new Set([
        "/opentelemetry.proto.collector.trace.v1.TraceService/Export",
        "/opentelemetry.proto.collector.logs.v1.LogsService/Export",
        "/opentelemetry.proto.collector.metrics.v1.MetricsService/Export",
      ]),
    );
  } finally {
    await collector.close();
    await rm(directory, { recursive: true, force: true });
  }
});
