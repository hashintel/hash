import { describe, expect, it, vi } from "vitest";

import { getDocumentUri } from "./document-uris";
import { createLanguageClient } from "./language-client";
import { createSDCPN } from "./language-service/create-sdcpn.test-helpers";

import type { LspTransport } from "./transport";
import type {
  ClientMessage,
  NetAnalysis,
  PublishDiagnosticsParams,
  ServerMessage,
} from "./worker/protocol";
import type { Diagnostic } from "vscode-languageserver-types";

const createFakeTransport = () => {
  let listener: ((message: ServerMessage) => void) | null = null;
  const sent: ClientMessage[] = [];
  const transport: LspTransport = {
    send(message) {
      sent.push(message);
    },
    onMessage(next) {
      listener = next;
      return () => {
        listener = null;
      };
    },
    terminate: vi.fn(),
  };
  const publish = (params: PublishDiagnosticsParams[]) =>
    listener?.({
      jsonrpc: "2.0",
      method: "textDocument/publishDiagnostics",
      params,
    });
  const respond = (id: number, result: PublishDiagnosticsParams[]) =>
    listener?.({ jsonrpc: "2.0", id, result });
  const push = (message: ServerMessage) => listener?.(message);
  return { transport, sent, publish, respond, push };
};

const diagnostic = (message: string): Diagnostic => ({
  range: {
    start: { line: 0, character: 0 },
    end: { line: 0, character: 1 },
  },
  message,
  severity: 1,
});

describe("createLanguageClient diagnostics", () => {
  it("resolves repeated clean diagnostic requests independently", async () => {
    const { transport, sent, respond } = createFakeTransport();
    const client = createLanguageClient({ transport });
    const definition = createSDCPN();

    const first = client.requestDiagnostics(definition);
    respond(0, []);
    await expect(first).resolves.toMatchObject({ total: 0, errorCount: 0 });

    const second = client.requestDiagnostics(definition);
    respond(1, []);
    await expect(second).resolves.toMatchObject({ total: 0, errorCount: 0 });
    expect(sent.map((message) => message.method)).toEqual([
      "sdcpn/diagnostics",
      "sdcpn/diagnostics",
    ]);
  });

  it("resolves a clean request after a dirty request", async () => {
    const { transport, respond } = createFakeTransport();
    const client = createLanguageClient({ transport });
    const definition = createSDCPN();

    const dirty = client.requestDiagnostics(definition);
    respond(0, [{ uri: "inmemory://a", diagnostics: [diagnostic("dirty")] }]);
    await expect(dirty).resolves.toMatchObject({ total: 1, errorCount: 1 });

    const clean = client.requestDiagnostics(definition);
    respond(1, []);
    await expect(clean).resolves.toMatchObject({ total: 0, errorCount: 0 });
  });

  it("correlates each response to the exact requested definition", async () => {
    const { transport, sent, respond } = createFakeTransport();
    const client = createLanguageClient({ transport });
    const firstDefinition = createSDCPN();
    const secondDefinition = createSDCPN({
      parameters: [{ id: "second", name: "Second" }],
    });

    const first = client.requestDiagnostics(firstDefinition);
    const second = client.requestDiagnostics(secondDefinition);
    respond(1, []);
    respond(0, [
      { uri: "inmemory://first", diagnostics: [diagnostic("first")] },
    ]);

    await expect(first).resolves.toMatchObject({ total: 1 });
    await expect(second).resolves.toMatchObject({ total: 0 });
    expect(sent).toMatchObject([
      { id: 0, params: { sdcpn: firstDefinition } },
      { id: 1, params: { sdcpn: secondDefinition } },
    ]);
  });

  it("counts the errors that stop a run, and not those of a metric, a constraint or a visualizer", () => {
    const { transport, publish } = createFakeTransport();
    const client = createLanguageClient({ transport });
    publish([
      {
        uri: getDocumentUri("transition-lambda", "serve"),
        diagnostics: [diagnostic("lambda")],
      },
      {
        uri: getDocumentUri("metric", "backlog"),
        diagnostics: [diagnostic("metric")],
      },
      {
        uri: getDocumentUri("constraint", "short"),
        diagnostics: [diagnostic("constraint")],
      },
      {
        uri: getDocumentUri("place-visualizer", "queue"),
        diagnostics: [diagnostic("visualizer")],
      },
    ]);

    expect(client.diagnostics.get()).toMatchObject({ total: 4, errorCount: 1 });
  });

  it("correlates snapshot responses without waiting for diagnostic changes", async () => {
    const { transport, publish, respond, sent } = createFakeTransport();
    const client = createLanguageClient({ transport });
    const definition = {
      places: [],
      transitions: [],
      parameters: [],
      types: [],
      differentialEquations: [],
    };
    const first = client.requestDiagnostics(definition);
    const second = client.requestDiagnostics(definition);
    publish([
      {
        uri: "inmemory://session",
        diagnostics: [diagnostic("unrelated session")],
      },
    ]);
    respond(1, []);
    respond(0, [
      { uri: "inmemory://net", diagnostics: [diagnostic("net error")] },
    ]);

    expect((await first).byUri.get("inmemory://net")?.[0]?.message).toBe(
      "net error",
    );
    expect((await second).errorCount).toBe(0);
    expect(client.diagnostics.get().byUri.has("inmemory://session")).toBe(true);
    expect(sent).toContainEqual({
      jsonrpc: "2.0",
      id: 0,
      method: "sdcpn/diagnostics",
      params: { sdcpn: definition, extensions: undefined },
    });
  });

  it("rejects a snapshot request when the worker is disposed", async () => {
    const { transport } = createFakeTransport();
    const client = createLanguageClient({ transport });
    const response = client.requestDiagnostics({
      places: [],
      transitions: [],
      parameters: [],
      types: [],
      differentialEquations: [],
    });
    client.dispose();
    await expect(response).rejects.toThrow();
  });
  it("notifies subscribers only when a publish changed a diagnostic", () => {
    const { transport, publish } = createFakeTransport();
    const client = createLanguageClient({ transport });
    const onChange = vi.fn();
    client.diagnostics.subscribe(onChange);

    publish([{ uri: "inmemory://a", diagnostics: [diagnostic("x")] }]);
    publish([{ uri: "inmemory://a", diagnostics: [diagnostic("x")] }]);
    expect(onChange).toHaveBeenCalledTimes(1);

    publish([{ uri: "inmemory://a", diagnostics: [diagnostic("y")] }]);
    expect(onChange).toHaveBeenCalledTimes(2);

    publish([]);
    expect(onChange).toHaveBeenCalledTimes(3);
    expect(client.diagnostics.get().total).toBe(0);
  });

  it("keeps the net analysis the server pushes, and only notifies on a change", () => {
    const { transport, push } = createFakeTransport();
    const client = createLanguageClient({ transport });
    const onChange = vi.fn();
    client.netAnalysis.subscribe(onChange);
    const pushAnalysis = (params: NetAnalysis) =>
      push({ jsonrpc: "2.0", method: "sdcpn/netAnalysis", params });
    const netClass = {
      time: "untimed",
      coloring: "none",
      chance: null,
    } as const;
    const analysis: NetAnalysis = {
      metricShapes: { m1: "discrete", m2: "continuous" },
      netClass,
    };

    pushAnalysis(analysis);
    pushAnalysis({ ...analysis, netClass: { ...netClass } });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(client.netAnalysis.get()).toEqual(analysis);

    pushAnalysis({ ...analysis, metricShapes: { m1: "continuous" } });
    expect(onChange).toHaveBeenCalledTimes(2);

    pushAnalysis({
      metricShapes: { m1: "continuous" },
      netClass: { ...netClass, chance: "deterministic" },
    });
    expect(onChange).toHaveBeenCalledTimes(3);
  });

  it("keeps the array of a document whose diagnostics did not change", () => {
    const { transport, publish } = createFakeTransport();
    const client = createLanguageClient({ transport });

    publish([
      { uri: "inmemory://a", diagnostics: [diagnostic("x")] },
      { uri: "inmemory://b", diagnostics: [diagnostic("y")] },
    ]);
    const untouched = client.diagnostics.get().byUri.get("inmemory://a");

    publish([
      { uri: "inmemory://a", diagnostics: [diagnostic("x")] },
      { uri: "inmemory://b", diagnostics: [diagnostic("z")] },
    ]);
    const snapshot = client.diagnostics.get();
    expect(snapshot.byUri.get("inmemory://a")).toBe(untouched);
    expect(snapshot.byUri.get("inmemory://b")?.[0]?.message).toBe("z");
    expect(snapshot.total).toBe(2);
    expect(snapshot.errorCount).toBe(2);
  });
});

describe("createLanguageClient run gate", () => {
  it("leaves a place visualizer's errors out of the error count", () => {
    const { transport, publish } = createFakeTransport();
    const client = createLanguageClient({ transport });

    publish([
      {
        uri: "inmemory://sdcpn/places/Queue/visualizer.jsx",
        diagnostics: [diagnostic("misspelt attribute")],
      },
      {
        uri: "inmemory://sdcpn/transitions/Serve/lambda.ts",
        diagnostics: [diagnostic("not a boolean")],
      },
    ]);

    // Both documents keep their diagnostics; only the lambda's gates a run.
    expect(client.diagnostics.get()).toMatchObject({ total: 2, errorCount: 1 });
    expect(
      client.diagnostics
        .get()
        .byUri.get("inmemory://sdcpn/places/Queue/visualizer.jsx"),
    ).toHaveLength(1);
  });
});
