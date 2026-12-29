import { describe, expect, it } from "vitest";

import { getDocumentUri } from "../document-uris";
import { createLanguageClient } from "../language-client";
import { createSDCPN } from "../language-service/create-sdcpn.test-helpers";
import { createInProcessLanguageServer } from "./in-process-language-server";

import type { SDCPN } from "../../types/sdcpn";
import type { DiagnosticsSnapshot, LanguageClient } from "../language-client";

const netReading = (parameterName: string, read = parameterName): SDCPN =>
  createSDCPN({
    parameters: [{ id: parameterName, name: parameterName }],
    places: [{ id: "queue", name: "Queue" }],
    transitions: [
      {
        id: "serve",
        lambdaType: "stochastic",
        inputArcs: [{ placeId: "queue", weight: 1, type: "standard" }],
        lambdaCode: `return parameters.${read};`,
      },
    ],
  });

const cleanNet = () => netReading("rate");
const brokenNet = () => netReading("rate", "missing");

const lambdaUri = getDocumentUri("transition-lambda", "serve");

/** The first snapshot the server pushes after this call. */
const nextPush = (client: LanguageClient) =>
  new Promise<DiagnosticsSnapshot>((resolve) => {
    const unsubscribe = client.diagnostics.subscribe((snapshot) => {
      unsubscribe();
      resolve(snapshot);
    });
  });

describe("createInProcessLanguageServer", () => {
  it("checks the net it is initialized with and pushes its diagnostics", async () => {
    const client = createLanguageClient({
      createWorker: createInProcessLanguageServer,
    });

    const pushed = nextPush(client);
    client.initialize(brokenNet());
    const snapshot = await pushed;

    expect(snapshot.errorCount).toBe(1);
    expect(snapshot.byUri.get(lambdaUri)?.[0]?.message).toContain("missing");
    client.dispose();
  });

  it("answers a request with the diagnostics of the net given", async () => {
    const client = createLanguageClient({
      createWorker: createInProcessLanguageServer,
    });

    await expect(client.requestDiagnostics(cleanNet())).resolves.toMatchObject({
      total: 0,
      errorCount: 0,
    });
    await expect(client.requestDiagnostics(brokenNet())).resolves.toMatchObject(
      { errorCount: 1 },
    );
    client.dispose();
  });

  it("keeps the net of one server apart from the net of another", async () => {
    const first = createLanguageClient({
      createWorker: createInProcessLanguageServer,
    });
    const second = createLanguageClient({
      createWorker: createInProcessLanguageServer,
    });
    first.initialize(netReading("alpha"));
    second.initialize(netReading("beta"));

    const afterTheDot = { line: 0, character: "return parameters.".length };
    const [fromFirst, fromSecond] = await Promise.all([
      first.requestCompletion(lambdaUri, afterTheDot),
      second.requestCompletion(lambdaUri, afterTheDot),
    ]);

    expect(fromFirst.items.map((item) => item.label)).toEqual(["alpha"]);
    expect(fromSecond.items.map((item) => item.label)).toEqual(["beta"]);
    first.dispose();
    second.dispose();
  });

  it("checks nothing again for a document whose text did not change", async () => {
    let publishes = 0;
    const client = createLanguageClient({
      createWorker: () => {
        const worker = createInProcessLanguageServer();
        worker.addEventListener("message", ({ data }) => {
          if (
            "method" in data &&
            data.method === "textDocument/publishDiagnostics"
          ) {
            publishes += 1;
          }
        });
        return worker;
      },
    });
    /** The server answers in order, so what it published for the messages before is in. */
    const answered = () =>
      client.requestHover(lambdaUri, { line: 0, character: 0 });

    client.initialize(cleanNet());
    await answered();
    expect(publishes).toBe(1);

    client.notifyDocumentChanged(lambdaUri, "return parameters.rate;");
    await answered();
    expect(publishes).toBe(1);

    client.notifyDocumentChanged(lambdaUri, "return parameters.missing;");
    await answered();
    expect(publishes).toBe(2);
    expect(client.diagnostics.get().errorCount).toBe(1);
    client.dispose();
  });

  it("rejects the requests that wait when the client is disposed", async () => {
    const client = createLanguageClient({
      createWorker: createInProcessLanguageServer,
    });

    const waiting = client.requestDiagnostics(cleanNet());
    client.dispose();

    await expect(waiting).rejects.toThrow("Worker terminated");
  });
});
