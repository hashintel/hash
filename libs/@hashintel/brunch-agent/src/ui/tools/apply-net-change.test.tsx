/** @vitest-environment jsdom */
/**
 * `net_change` as the page runs it: an issued call is claimed, admitted,
 * started and settled through Brunch's in-band browser calls, and applies its
 * changes in order against the editor's document, one outcome per change.
 */
import { cleanup } from "@testing-library/react";
import * as v from "valibot";
import { afterEach, expect, test, vi } from "vitest";

import {
  brunchTools,
  canonicalContent,
  netChangeBrowserOutputSchema,
  netChangeLedgerEntries,
} from "@hashintel/brunch-agent";
import {
  createJsonDocHandle,
  createPetrinaut,
  type SDCPN,
  toPetrinautId,
} from "@hashintel/petrinaut-core";

import { createInBandBrowserCalls } from "../../client/tools/in-band-browser-call";
import { createTestEditorApi } from "../chat/testing/create-test-editor-api";
import {
  type BrunchMutationApprovalCoordinator,
  createBrunchMutationAdmission,
  createBrunchMutationApprovalCoordinator,
} from "./brunch-mutation-approval";
import {
  createCanonicalPetrinautHostTools,
  EMPTY_CANONICAL_PETRINAUT_REPLAY,
} from "./brunch-petrinaut-tools";
import { documentRevisionOf } from "./shared/document-revision";

import type { FlueClient } from "@flue/sdk";
import type {
  BrowserCallResultBody,
  ClientToolResultMetadata,
} from "@hashintel/brunch-agent";

vi.hoisted(() => {
  window.matchMedia = (media) => ({
    media,
    matches: false,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent: () => true,
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const emptyNet: SDCPN = {
  places: [],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
};
const addPlace = (id: string, name: string) => [
  "addPlace",
  {
    id,
    name,
    colorId: null,
    dynamicsEnabled: false,
    x: 0,
    y: 0,
    targetComponentId: null,
  },
];
const addTransition = (id: string, name: string) => [
  "addTransition",
  {
    id,
    name,
    inputArcs: [],
    outputArcs: [],
    lambdaType: "predicate",
    lambdaCode: "",
    transitionKernelCode: "",
    x: 0,
    y: 0,
    targetComponentId: null,
  },
];
const addArc = (transitionId: string, placeId: string, weight = 1) => [
  "addArc",
  {
    transitionId,
    arcDirection: "input",
    placeId,
    weight,
    targetComponentId: null,
  },
];
const binding = { conversationId: "conversation", documentId: "document" };

/**
 * One editor, its host tools and the page's in-band calls, as the website
 * binds them. `issue` runs one issued `net_change` call as the page does
 * and returns what the browser posted as its result.
 */
const createPage = ({
  initial = emptyNet,
  approval,
}: {
  initial?: SDCPN;
  approval?: BrunchMutationApprovalCoordinator;
} = {}) => {
  const instance = createPetrinaut({
    document: createJsonDocHandle({
      id: "document",
      initial: structuredClone(initial),
      capabilities: { disabledExtensions: [] },
    }),
  });
  const api = createTestEditorApi(instance, {});
  const host = createCanonicalPetrinautHostTools({
    handle: instance.handle,
    readTitle: () => "Untitled",
    replayReadiness: {
      status: "ready",
      replay: EMPTY_CANONICAL_PETRINAUT_REPLAY,
    },
  });
  const tool = host.tools.find(
    ({ toolName }) => toolName === brunchTools.netChange,
  );
  if (!tool) throw new Error("The page has no net_change.");
  const revision = () => {
    const definition = instance.handle.doc();
    if (!definition) throw new Error("The test document is unavailable.");
    return documentRevisionOf(definition);
  };
  const issue = async (
    toolCallId: string,
    input: unknown,
    expectedRevision?: string,
  ) => {
    const posted: { url: string; body: unknown }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (url, init) => {
        if (init?.method === "POST") {
          posted.push({
            url: url instanceof Request ? url.url : url.toString(),
            body: JSON.parse(
              typeof init.body === "string" ? init.body : "null",
            ) as unknown,
          });
          return new Response(null, { status: 204 });
        }
        return Response.json({
          capability: "capability",
          binding: canonicalContent(binding),
          toolName: brunchTools.netChange,
          input,
          ...(expectedRevision === undefined ? {} : { expectedRevision }),
        });
      }),
    );
    const calls = createInBandBrowserCalls({
      client: Promise.resolve({
        url: "http://brunch.local/agents/chat/instance",
      } as FlueClient),
      actorKey: "owner",
      binding,
      metadataFor: host.clientToolResultMetadataFor,
      prepareInput: host.mapClientToolInput,
      admit: createBrunchMutationAdmission(
        approval ?? createBrunchMutationApprovalCoordinator(),
        () => instance.handle.doc(),
      ),
      acceptsRevision: host.acceptsRevision,
    });
    const failure = await calls
      .run(
        {
          toolCallId,
          toolName: brunchTools.netChange,
          input,
          signal: new AbortController().signal,
        },
        async (issued) =>
          tool.execute({
            input: tool.inputParser.parse(issued),
            edit: api.document.edit,
            handle: instance.handle,
            readDiagnosticsContext: async () => "No diagnostics",
            document: api.document,
            experiments: api.experiments,
            toolCallId,
            signal: new AbortController().signal,
          }),
      )
      .then(
        () => undefined,
        (error: unknown) => error,
      );
    const result = posted.find(({ url }) => url.endsWith(`/${toolCallId}`))
      ?.body as BrowserCallResultBody | undefined;
    return {
      failure,
      result,
      metadata: result?.metadata as ClientToolResultMetadata | undefined,
      posted,
    };
  };
  return { instance, issue, revision };
};

/** An approval coordinator that allows every call and counts the calls it was asked about. */
const countingApproval = () => {
  const asked: string[] = [];
  const coordinator = createBrunchMutationApprovalCoordinator();
  return {
    asked,
    coordinator: {
      ...coordinator,
      request: async ({ toolCallId }: { toolCallId: string }) => {
        asked.push(toolCallId);
        return { decision: "allow" } as const;
      },
    },
  };
};

test("three changes apply in order, each with its outcome, and the call settles with the revisions and the net read back", async () => {
  const page = createPage();
  const before = page.revision();
  const { failure, result, metadata } = await page.issue("call-1", {
    changes: [
      addPlace("queue", "Queue"),
      addTransition("serve", "Serve"),
      addArc("serve", "queue"),
    ],
  });
  expect(failure).toBeUndefined();
  expect(result?.output).toEqual({
    changes: [
      { status: "applied", title: expect.any(String) as unknown },
      { status: "applied", title: expect.any(String) as unknown },
      { status: "applied", title: expect.any(String) as unknown },
    ],
  });
  const definition = page.instance.handle.doc();
  expect(definition?.places.map(({ id }) => id)).toEqual([
    toPetrinautId("queue"),
  ]);
  expect(definition?.transitions[0]?.inputArcs).toEqual([
    { placeId: toPetrinautId("queue"), weight: 1, type: "standard" },
  ]);
  expect(metadata?.documentRevision).toEqual({
    before,
    after: page.revision(),
  });
  expect(metadata?.readBack?.transitions).toHaveLength(1);
});

test("a change that throws part-way keeps the changes before it, reports each change, and the next change call is not refused as stale", async () => {
  const page = createPage();
  const before = page.revision();
  const { failure, result, metadata } = await page.issue("call-1", {
    changes: [
      addPlace("queue", "Queue"),
      addArc("missing", "queue"),
      addPlace("buffer", "Buffer"),
    ],
  });
  expect(failure).toBeUndefined();
  expect(result?.output).toEqual({
    changes: [
      { status: "applied", title: expect.any(String) as unknown },
      { status: "failed", reason: expect.any(String) as unknown },
      { status: "not-attempted" },
    ],
  });
  expect(page.instance.handle.doc()?.places.map(({ id }) => id)).toEqual([
    toPetrinautId("queue"),
  ]);
  const after = page.revision();
  expect(after).not.toBe(before);
  expect(metadata?.documentRevision).toEqual({ before, after });
  expect(metadata?.readBack?.places).toHaveLength(1);

  // Issued against the net the first call's result showed.
  const next = await page.issue(
    "call-2",
    { changes: [addPlace("buffer", "Buffer")] },
    after,
  );
  expect(next.failure).toBeUndefined();
  expect(next.result?.output).toEqual({
    changes: [{ status: "applied", title: expect.any(String) as unknown }],
  });
  expect(page.instance.handle.doc()?.places).toHaveLength(2);
});

test("a call without a removal asks no approval, and a call with one asks once for the whole call", async () => {
  const approval = countingApproval();
  const page = createPage({ approval: approval.coordinator });
  await page.issue("adds", {
    changes: [addPlace("queue", "Queue"), addPlace("buffer", "Buffer")],
  });
  expect(approval.asked).toEqual([]);
  const { result } = await page.issue("removes", {
    changes: [
      ["removePlace", { placeId: "queue", targetComponentId: null }],
      ["removePlace", { placeId: "buffer", targetComponentId: null }],
      addPlace("done", "Done"),
    ],
  });
  expect(approval.asked).toEqual(["removes"]);
  expect(result?.output).toMatchObject({
    changes: [
      { status: "applied" },
      { status: "applied" },
      { status: "applied" },
    ],
  });
  expect(page.instance.handle.doc()?.places.map(({ id }) => id)).toEqual([
    toPetrinautId("done"),
  ]);
});

test("a denied call applies none of its changes", async () => {
  const coordinator = createBrunchMutationApprovalCoordinator();
  const page = createPage({
    initial: {
      ...emptyNet,
      places: [
        {
          id: toPetrinautId("queue"),
          name: "Queue",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
    },
    approval: {
      ...coordinator,
      request: async () => ({ decision: "deny", reason: "No." }) as const,
    },
  });
  const { result } = await page.issue("removes", {
    changes: [
      addPlace("buffer", "Buffer"),
      ["removePlace", { placeId: "queue", targetComponentId: null }],
    ],
  });
  expect(result?.output).toEqual({ applied: false, reason: "No." });
  expect(page.instance.handle.doc()?.places).toHaveLength(1);
});

test("an arc added again at another weight, and an update to a place that doesn't exist, come back unchanged; the call goes on, and reasons naming them are not recorded", async () => {
  const page = createPage();
  const input = {
    changes: [
      addPlace("queue", "Queue"),
      addTransition("serve", "Serve"),
      addArc("serve", "queue"),
      addArc("serve", "queue", 5),
      [
        "updatePlace",
        {
          placeId: "ghost",
          targetComponentId: null,
          update: { name: "Ghost" },
        },
      ],
      addPlace("after", "After"),
    ],
    reflections: [
      { text: "Weight five.", netElements: [{ id: "$m3" }] },
      { text: "Ghost renamed.", netElements: [{ id: "ghost" }] },
      { text: "After the desk.", netElements: [{ id: "$m5" }] },
    ],
  };
  const { failure, result } = await page.issue("call-1", input);
  expect(failure).toBeUndefined();
  // What the browser reports today: Petrinaut's mutation leaves the
  // document as it was in both cases, though neither is as the change asked.
  expect(result?.output).toEqual({
    changes: [
      { status: "applied", title: expect.any(String) as unknown },
      { status: "applied", title: expect.any(String) as unknown },
      { status: "applied", title: expect.any(String) as unknown },
      {
        status: "unchanged",
        reason: "Added input arc left the document unchanged.",
      },
      {
        status: "unchanged",
        reason: "Updated place Ghost left the document unchanged.",
      },
      { status: "applied", title: expect.any(String) as unknown },
    ],
  });
  expect(page.instance.handle.doc()?.transitions[0]?.inputArcs).toEqual([
    { placeId: toPetrinautId("queue"), weight: 1, type: "standard" },
  ]);
  expect(page.instance.handle.doc()?.places).toHaveLength(2);

  const outcomes = v.parse(
    netChangeBrowserOutputSchema,
    result?.output,
  ).changes;
  expect(netChangeLedgerEntries({ input, outcomes })).toEqual({
    entries: [
      [
        "reflection/create",
        {
          text: "After the desk.",
          netElements: [{ id: toPetrinautId("after") }],
        },
      ],
    ],
    notRecorded: [
      {
        reflection: 0,
        reason:
          "$m3 left the net unchanged: Added input arc left the document unchanged.",
      },
      {
        reflection: 1,
        reason:
          "ghost is a target of $m4, which left the net unchanged: Updated place Ghost left the document unchanged.",
      },
    ],
  });
});
