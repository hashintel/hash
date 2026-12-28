import { afterEach, describe, expect, it, vi } from "vitest";

import { resolvedLibraries } from "../composition/imports";
import { inlineImports } from "../composition/inline-imports";
import { logistics } from "../composition/libraries.test-helpers";
import { toPetrinautId } from "../document/petrinaut-id";
import { createJsonDocHandle } from "../handle/json-doc-handle/create-json-doc-handle";
import { getDocumentUri } from "../lsp/document-uris";
import { createSDCPN } from "../lsp/language-service/create-sdcpn.test-helpers";
import { createInProcessLanguageServer } from "../lsp/worker/in-process-language-server";
import { createReadableStore } from "../store";
import { createPetrinaut } from "./instance";
import { followPace } from "./language";

import type { Library } from "../composition/libraries";
import type { WorkerLike } from "../environment/environment";
import type { DocHandleState } from "../handle";
import type { ClientMessage, ServerMessage } from "../lsp/worker/protocol";
import type { SDCPN } from "../types/sdcpn";

const serveId = toPetrinautId("serve");
const lambdaUri = getDocumentUri("transition-lambda", serveId);

/** A net whose one transition reads the parameter `rate`. */
const net = (): SDCPN =>
  createSDCPN({
    parameters: [{ id: "rate", name: "rate" }],
    places: [{ id: "queue", name: "Queue" }],
    transitions: [
      {
        id: "serve",
        lambdaType: "stochastic",
        inputArcs: [{ placeId: "queue", weight: 1, type: "standard" }],
        lambdaCode: "return parameters.rate;",
      },
    ],
  });

/** The net above, with an instance of a component it takes from a library. */
const composedNet = (): SDCPN => ({
  ...net(),
  imports: [{ id: logistics.id }],
  componentInstances: [
    {
      id: "belt-1",
      name: "Belt1",
      component: { from: logistics.id, id: "belt" },
      parameterValues: {},
      x: 0,
      y: 0,
    },
  ],
});

const documentOf = (initial: SDCPN) => createJsonDocHandle({ initial });

/** A language server that answers nothing and records what it is sent. */
const recordingServer = () => {
  const posted: ClientMessage[] = [];
  const terminate = vi.fn();
  const createWorker = vi.fn((): WorkerLike<ClientMessage, ServerMessage> => ({
    postMessage: (message) => {
      posted.push(message);
    },
    addEventListener: () => {},
    terminate,
  }));
  return {
    createWorker,
    posted,
    terminate,
    methods: () => posted.map((message) => message.method),
  };
};

const withRecordingServer = (initial: SDCPN = net()) => {
  const server = recordingServer();
  const instance = createPetrinaut({
    document: documentOf(initial),
    languageServer: server.createWorker,
  });
  return { ...server, instance, language: instance.language };
};

const withRealServer = () => {
  const instance = createPetrinaut({
    document: documentOf(net()),
    languageServer: createInProcessLanguageServer,
  });
  return { instance, language: instance.language };
};

const setLambda = (
  instance: ReturnType<typeof createPetrinaut>,
  lambdaCode: string,
) =>
  instance.mutations.updateTransition({
    transitionId: serveId,
    update: { lambdaCode },
  });

/** Long enough for the scheduled sync to run and for the server to be created. */
const settled = async () => {
  for (let turn = 0; turn < 8; turn++) {
    await Promise.resolve();
  }
};

/** A request nothing answers is rejected when the instance is disposed. */
const unanswered = (request: Promise<unknown>) => {
  request.catch(() => {});
};

describe("the language service of an instance", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("is null for an instance created without a language server", () => {
    const instance = createPetrinaut({ document: documentOf(net()) });

    expect(instance.language).toBeNull();
  });

  it("starts no server until it is used", async () => {
    const { instance, language, createWorker } = withRecordingServer();

    setLambda(instance, "return 1;");
    language.diagnostics.get();
    await settled();
    expect(createWorker).not.toHaveBeenCalled();

    unanswered(language.diagnose());
    await settled();
    expect(createWorker).toHaveBeenCalledTimes(1);
    instance.dispose();
  });

  describe("diagnose", () => {
    it("checks the document as it stands, with no subscriber", async () => {
      const { instance, language } = withRealServer();

      const clean = await language.diagnose();
      expect(clean.errorCount).toBe(0);
      expect(clean.net).toBe(instance.definition.get());

      setLambda(instance, "return parameters.missing;");
      const broken = await language.diagnose();
      expect(broken.errorCount).toBe(1);
      expect(broken.byUri.get(lambdaUri)?.[0]?.message).toContain("missing");
      expect(broken.net).toBe(instance.definition.get());

      setLambda(instance, "return parameters.rate;");
      await expect(language.diagnose()).resolves.toMatchObject({
        errorCount: 0,
      });
      instance.dispose();
    });

    it("resolves to the document it checked when the document changed meanwhile", async () => {
      const { instance, language } = withRealServer();
      const asked = instance.definition.get();

      const checking = language.diagnose();
      setLambda(instance, "return parameters.missing;");
      const checked = await checking;

      expect(checked.net).toBe(asked);
      expect(checked.net).not.toBe(instance.definition.get());
      expect(checked.errorCount).toBe(0);
      instance.dispose();
    });

    it("checks the net as it runs, with the components of its imports inlined", async () => {
      const { instance, language, posted } = (() => {
        const server = recordingServer();
        const created = createPetrinaut({
          document: documentOf(composedNet()),
          resolveImport: () => logistics,
          languageServer: server.createWorker,
        });
        return { ...server, instance: created, language: created.language };
      })();

      unanswered(language.diagnose());
      await settled();

      const [request] = posted;
      const inlined = inlineImports(
        instance.definition.get(),
        resolvedLibraries(instance.imports.get()),
      );
      expect(inlined.components?.map(({ name }) => name)).toEqual(["Belt"]);
      expect(request).toMatchObject({
        method: "sdcpn/diagnostics",
        params: { sdcpn: inlined },
      });
      instance.dispose();
    });

    it("rejects with the reason when the server cannot start", async () => {
      const instance = createPetrinaut({
        document: documentOf(net()),
        languageServer: () => {
          throw new Error("Worker is not defined");
        },
      });

      await expect(instance.language.diagnose()).rejects.toThrow(
        "The language server did not start: Worker is not defined",
      );
    });

    it("waits for a document that is still loading", async () => {
      const loaded = documentOf(net());
      let load: () => void = () => {};
      const loading = new Promise<void>((resolve) => {
        load = resolve;
      });
      const state = createReadableStore<DocHandleState>("loading");
      const server = recordingServer();
      const instance = createPetrinaut({
        document: {
          ...loaded,
          state,
          whenReady: () => loading,
          doc: () => (state.get() === "ready" ? loaded.doc() : undefined),
        },
        languageServer: server.createWorker,
      });

      unanswered(instance.language.diagnose());
      await settled();
      expect(server.posted).toEqual([]);

      state.set("ready");
      load();
      await settled();

      expect(server.posted).toMatchObject([
        { method: "sdcpn/diagnostics", params: { sdcpn: loaded.doc() } },
      ]);
      instance.dispose();
    });

    it("waits for an import that is still resolving", async () => {
      let resolveLibrary: (library: Library) => void = () => {};
      const server = recordingServer();
      const instance = createPetrinaut({
        document: documentOf(composedNet()),
        resolveImport: () =>
          new Promise<Library>((resolve) => {
            resolveLibrary = resolve;
          }),
        languageServer: server.createWorker,
      });

      unanswered(instance.language.diagnose());
      await settled();
      expect(server.posted).toEqual([]);

      resolveLibrary(logistics);
      await settled();

      const inlined = inlineImports(
        instance.definition.get(),
        resolvedLibraries(instance.imports.get()),
      );
      expect(inlined.components?.map(({ name }) => name)).toEqual(["Belt"]);
      expect(server.posted).toMatchObject([
        { method: "sdcpn/diagnostics", params: { sdcpn: inlined } },
      ]);
      instance.dispose();
    });

    it("rejects a check that waits when the instance is disposed", async () => {
      const instance = createPetrinaut({
        document: documentOf(composedNet()),
        resolveImport: () => new Promise<Library>(() => {}),
        languageServer: recordingServer().createWorker,
      });

      const checking = instance.language.diagnose();
      instance.dispose();

      await expect(checking).rejects.toThrow(
        "The instance was disposed before the check.",
      );
    });
  });

  it("says why its server could not start, to a caller that only subscribes", async () => {
    const instance = createPetrinaut({
      document: documentOf(net()),
      languageServer: () => {
        throw new Error("Worker is not defined");
      },
    });
    expect(instance.language.failure.get()).toBeNull();

    instance.language.diagnostics.subscribe(() => {});
    await settled();

    expect(instance.language.failure.get()).toBe(
      "The language server did not start: Worker is not defined",
    );
    instance.dispose();
  });

  describe("its stores", () => {
    it("follow the document while they have a subscriber", async () => {
      const { instance, language } = withRealServer();
      const unsubscribe = language.diagnostics.subscribe(() => {});

      setLambda(instance, "return parameters.missing;");
      await vi.waitFor(() =>
        expect(language.diagnostics.get().errorCount).toBe(1),
      );

      setLambda(instance, "return parameters.rate;");
      await vi.waitFor(() =>
        expect(language.diagnostics.get().errorCount).toBe(0),
      );
      unsubscribe();
      instance.dispose();
    });

    it("tell the server once of a burst of changes", async () => {
      vi.useFakeTimers();
      const { instance, language, posted, methods } = withRecordingServer();
      language.netAnalysis.subscribe(() => {});
      await settled();
      expect(methods()).toEqual(["initialize"]);

      for (const lambdaCode of ["return 1;", "return 2;", "return 3;"]) {
        setLambda(instance, lambdaCode);
        vi.advanceTimersByTime(followPace.quiet - 1);
      }
      expect(methods()).toEqual(["initialize"]);

      vi.advanceTimersByTime(1);
      expect(methods()).toEqual(["initialize", "sdcpn/didChange"]);
      expect(posted[1]).toMatchObject({
        params: { sdcpn: instance.definition.get() },
      });
      instance.dispose();
    });

    it("tell the server during a burst that goes on", async () => {
      vi.useFakeTimers();
      const { instance, language, posted, methods } = withRecordingServer();
      language.diagnostics.subscribe(() => {});
      await settled();
      const step = followPace.quiet - 20;

      for (let waited = 0; waited < followPace.longestWait; waited += step) {
        expect(methods()).toEqual(["initialize"]);
        setLambda(instance, `return ${waited};`);
        vi.advanceTimersByTime(step);
      }

      expect(methods()).toEqual(["initialize", "sdcpn/didChange"]);
      expect(posted[1]).toMatchObject({
        params: { sdcpn: instance.definition.get() },
      });
      instance.dispose();
    });

    it("tell the server at the end of the turn on a host without timers", async () => {
      const { instance, language, methods } = withRecordingServer();
      language.diagnostics.subscribe(() => {});
      await settled();
      vi.stubGlobal("setTimeout", undefined);
      vi.stubGlobal("clearTimeout", undefined);

      setLambda(instance, "return 1;");
      setLambda(instance, "return 2;");
      await settled();

      expect(methods()).toEqual(["initialize", "sdcpn/didChange"]);
      instance.dispose();
    });

    it("tell the server of a library that resolves after the document was read", async () => {
      let resolveLibrary: (library: Library) => void = () => {};
      const server = recordingServer();
      const instance = createPetrinaut({
        document: documentOf(composedNet()),
        resolveImport: () =>
          new Promise<Library>((resolve) => {
            resolveLibrary = resolve;
          }),
        languageServer: server.createWorker,
      });
      instance.language.diagnostics.subscribe(() => {});
      await settled();
      expect(server.posted[0]).toMatchObject({
        method: "initialize",
        params: { sdcpn: instance.definition.get() },
      });

      resolveLibrary(logistics);
      await vi.waitFor(() =>
        expect(server.methods()).toEqual(["initialize", "sdcpn/didChange"]),
      );
      expect(server.posted[1]).toMatchObject({
        params: {
          sdcpn: inlineImports(
            instance.definition.get(),
            resolvedLibraries(instance.imports.get()),
          ),
        },
      });
      instance.dispose();
    });

    it("stop following when the last subscriber leaves", async () => {
      vi.useFakeTimers();
      const document = documentOf(net());
      let observers = 0;
      const server = recordingServer();
      const instance = createPetrinaut({
        document: {
          ...document,
          subscribe: (listener) => {
            observers += 1;
            const stop = document.subscribe(listener);
            return () => {
              observers -= 1;
              stop();
            };
          },
        },
        languageServer: server.createWorker,
      });
      const leaveDiagnostics = instance.language.diagnostics.subscribe(
        () => {},
      );
      const leaveAnalysis = instance.language.netAnalysis.subscribe(() => {});
      await settled();

      leaveDiagnostics();
      setLambda(instance, "return 1;");
      vi.advanceTimersByTime(followPace.quiet);
      expect(server.methods()).toEqual(["initialize", "sdcpn/didChange"]);
      expect(observers).toBeGreaterThan(0);

      setLambda(instance, "return 2;");
      leaveAnalysis();
      leaveAnalysis();
      expect(observers).toBe(0);
      setLambda(instance, "return 3;");
      vi.advanceTimersByTime(followPace.longestWait);
      expect(server.methods()).toEqual(["initialize", "sdcpn/didChange"]);
      instance.dispose();
    });

    it("start one server for a subscriber that leaves and comes back in one turn", async () => {
      const { instance, language, createWorker, methods } =
        withRecordingServer();

      language.diagnostics.subscribe(() => {})();
      language.diagnostics.subscribe(() => {});
      await settled();

      expect(createWorker).toHaveBeenCalledTimes(1);
      expect(methods()).toEqual(["initialize"]);
      instance.dispose();
    });

    it("start no server for a subscriber that left within the turn", async () => {
      const { instance, language, createWorker } = withRecordingServer();

      language.diagnostics.subscribe(() => {})();
      await settled();

      expect(createWorker).not.toHaveBeenCalled();
      instance.dispose();
    });
  });

  describe("a call the server answers from the net it holds", () => {
    const start = { line: 0, character: 0 };

    it("tells the server of the document first, with no subscriber", async () => {
      const { instance, language, posted, methods } = withRecordingServer();

      unanswered(language.requestCompletion(lambdaUri, start));
      await settled();
      expect(methods()).toEqual(["initialize", "textDocument/completion"]);
      expect(posted[0]).toMatchObject({
        params: { sdcpn: instance.definition.get() },
      });

      unanswered(language.requestHover(lambdaUri, start));
      expect(methods().slice(2)).toEqual(["textDocument/hover"]);

      setLambda(instance, "return 1;");
      language.notifyDocumentChanged(lambdaUri, "return 12;");
      expect(methods().slice(3)).toEqual([
        "sdcpn/didChange",
        "textDocument/didChange",
      ]);
      instance.dispose();
    });

    it("tells the server of the document at once while a store follows it", async () => {
      vi.useFakeTimers();
      const { instance, language, posted, methods } = withRecordingServer();
      language.diagnostics.subscribe(() => {});
      await settled();

      setLambda(instance, "return 1;");
      unanswered(language.requestCompletion(lambdaUri, start));
      expect(methods().slice(1)).toEqual([
        "sdcpn/didChange",
        "textDocument/completion",
      ]);
      expect(posted[1]).toMatchObject({
        params: { sdcpn: instance.definition.get() },
      });

      vi.advanceTimersByTime(followPace.longestWait);
      expect(methods()).toHaveLength(3);
      instance.dispose();
    });

    it("leaves a request that carries its own net as it is", async () => {
      const { instance, language, methods } = withRecordingServer();

      unanswered(language.requestHirArtifacts(net()));
      unanswered(language.requestFormatExpression("1+1"));
      await settled();

      expect(methods()).toEqual([
        "sdcpn/compileHirArtifacts",
        "sdcpn/formatExpression",
      ]);
      instance.dispose();
    });
  });

  it("ends with the instance", async () => {
    const { instance, language, terminate, methods } = withRecordingServer();
    const waiting = language.diagnose();
    await settled();

    instance.dispose();

    await expect(waiting).rejects.toThrow("Worker terminated");
    expect(terminate).toHaveBeenCalledTimes(1);
    await expect(language.diagnose()).rejects.toThrow(
      "LanguageClient disposed",
    );

    const sent = methods().length;
    language.diagnostics.subscribe(() => {});
    setLambda(instance, "return 1;");
    await settled();
    expect(methods()).toHaveLength(sent);
  });
});
