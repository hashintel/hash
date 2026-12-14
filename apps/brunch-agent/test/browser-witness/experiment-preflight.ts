/**
 * The pre-run check of an experiment's code, in the built website's bundled
 * worker in real Chrome: code that compiles starts its run, and code that
 * doesn't comes back as the run's error result naming the failing scenario.
 *
 * yarn workspace @apps/brunch-agent test:manual:browser:experiment-preflight
 * Scripted model responses only: no model turns and no spend. The build step
 * rebuilds the Brunch app and the Petrinaut website. The run keeps its result
 * and a screenshot in the printed temporary folder.
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  fauxAssistantMessage,
  fauxText,
  type Context,
} from "@earendil-works/pi-ai";

import { toPetrinautId, type SDCPN } from "@hashintel/petrinaut-core";
import {
  petrinautExperimentResultSchema,
  type PetrinautExperimentResult,
} from "@hashintel/petrinaut-core/experiments";

import { netCalls } from "../../src/shared/conversation/net-changes.ts";
import { loadBuiltBrunchApplication } from "../load-built-application.ts";
import {
  installFauxOpenai,
  openaiCallId,
  openBrowserFixture,
  prepareWitnessProcess,
  toolCall,
} from "./browser-fixture.ts";

const output = prepareWitnessProcess("experiment-preflight");
const faux = installFauxOpenai();

const documentId = toPetrinautId("experiment-preflight-net");
const ids = {
  queue: toPetrinautId("queue"),
  snapshot: toPetrinautId("snapshot"),
  looped: toPetrinautId("looped"),
  queueCount: toPetrinautId("queue-count"),
};
const net: SDCPN = {
  places: [
    {
      id: ids.queue,
      name: "Queue",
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
  scenarios: [
    {
      id: ids.snapshot,
      name: "Snapshot",
      scenarioParameters: [],
      parameterOverrides: {},
      initialState: { type: "per_place", content: { [ids.queue]: "3" } },
    },
    {
      id: ids.looped,
      name: "Looped",
      scenarioParameters: [],
      parameterOverrides: {},
      initialState: {
        type: "code",
        content: "for (const place of [1]) {}\nreturn { Queue: 3 };",
      },
    },
  ],
  metrics: [
    {
      id: ids.queueCount,
      name: "QueueCount",
      code: "return state.places.Queue.count;",
    },
  ],
};

const requestFor = (name: string, scenarioId: string) => ({
  name,
  scenarioId,
  scenarioParameterValues: {},
  runCount: 1,
  seed: 1,
  dt: 1,
  maxTime: 1,
  metricIds: [ids.queueCount],
  execution: { mode: "simulate" },
});

const reply = "Both experiments came back.";

/** The tool result the model saw for `toolName`, the latest one. */
const resultSeen = (context: Context, toolName: string) => {
  const result = context.messages.findLast(
    (message) => message.role === "toolResult" && message.toolName === toolName,
  );
  assert(
    result?.role === "toolResult",
    `No ${toolName} result reached the model`,
  );
  return result;
};

faux.setResponses([
  toolCall("getLatestNetDefinition", {}, "read"),
  toolCall(
    "createExperiment",
    requestFor("Compiles", ids.snapshot),
    "compiles",
  ),
  (context: Context) => {
    resultSeen(context, "createExperiment");
    return toolCall(
      "createExperiment",
      requestFor("Loops", ids.looped),
      "loops",
    );
  },
  (context: Context) => {
    resultSeen(context, "createExperiment");
    return fauxAssistantMessage([fauxText(reply)]);
  },
]);

process.stdout.write(`SCRIPTED experiment-preflight witness: ${output}\n`);
const app = await loadBuiltBrunchApplication();
const fixture = await openBrowserFixture(app);
try {
  const page = await fixture.openAssistant("/", {
    [documentId]: {
      id: documentId,
      revisionId: "initial-revision",
      title: "Preflight",
      lastUpdated: "2020-01-01T00:00:00.000Z",
      sdcpn: net,
    },
  });
  const workers: string[] = [];
  page.on("worker", (worker) => workers.push(worker.url()));

  const delivery = await fixture.ask(
    page,
    "Run the Compiles experiment, then the Loops experiment.",
    reply,
    120_000,
  );
  await page.screenshot({ path: join(output, "chat.png"), fullPage: true });

  const { client } = await fixture.conversationOf(page, delivery);
  const calls = netCalls(await client.history());
  const resultOf = (id: string): PetrinautExperimentResult => {
    const call = calls.find(
      ({ toolCallId }) => toolCallId === openaiCallId(id),
    );
    assert(call, `No ${id} call in history`);
    return petrinautExperimentResultSchema.parse(call.output);
  };
  // Every script the page fetched from the website's build, the check's
  // chunk among them, whenever it loaded.
  const chunkRequests = await page.evaluate(() =>
    performance
      .getEntriesByType("resource")
      .map(({ name }) => new URL(name).pathname)
      .filter((pathname) =>
        /\/check-experiment-code[.-][^/]*\.js$/u.test(pathname),
      ),
  );
  const compiles = resultOf("compiles");
  const loops = resultOf("loops");
  process.stdout.write(`COMPILES: ${JSON.stringify(compiles)}\n`);
  process.stdout.write(`LOOPS: ${JSON.stringify(loops)}\n`);
  process.stdout.write(`CHUNK REQUESTS: ${JSON.stringify(chunkRequests)}\n`);
  process.stdout.write(`WORKERS: ${JSON.stringify(workers)}\n`);

  // Code that compiles starts its run: the run made an experiment.
  assert.equal(compiles.status, "complete");
  assert(compiles.experimentId, "The compiling request started no experiment");
  assert.doesNotMatch(compiles.message ?? "", /did not start/u);

  // Code that doesn't compile starts nothing and names its scenario.
  assert.equal(loops.status, "error");
  assert.equal(loops.experimentId, null);
  assert.match(
    loops.message ?? "",
    /^The experiment did not start because its code does not compile:\nScenario "Looped" did not compile: /u,
  );

  // The checks ran in the website's bundled worker: its chunk was fetched
  // from the build, and the "did not compile" error above comes only from
  // that worker. Petrinaut's own workers are blobs too, so their count
  // proves nothing here.
  assert(chunkRequests.length > 0, "The page never loaded the check's chunk");
  assert.deepEqual(fixture.errors, []);
  assert.deepEqual(fixture.blocked, []);

  writeFileSync(
    join(output, "results.json"),
    JSON.stringify({ compiles, loops, chunkRequests, workers }, null, 2),
  );
  process.stdout.write("EXPERIMENT_PREFLIGHT_WITNESS_PASS\n");
} finally {
  try {
    await fixture.close();
  } finally {
    await app.stop();
  }
}
