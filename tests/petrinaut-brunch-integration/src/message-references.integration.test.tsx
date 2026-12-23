// @vitest-environment jsdom
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
} from "@earendil-works/pi-ai";
import { setProvider } from "@flue/runtime";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";

import { loadBuiltBrunchApplication } from "@apps/brunch-agent/testing/load-built-application";
import { assistantSelectionStorageKey } from "@apps/petrinaut-website/src/main/app/local-storage-demo/assistant-selection";
import { LocalStorageDemoApp } from "@apps/petrinaut-website/src/main/app/local-storage-demo/local-storage-demo-app";
import {
  parsePetrinautUserMessageBody,
  petrinautUserMessageText,
  readPetrinautSubmissionContext,
} from "@hashintel/brunch-agent";
import {
  findComposerField,
  replaceComposerText,
} from "@hashintel/brunch-agent/testing/composer-field";
import {
  observeFlue,
  viewFromObservation,
} from "@hashintel/brunch-agent/testing/conversation-layers";
import {
  InProcessLspWorker,
  NoopResizeObserver,
  preloadMonaco,
} from "@hashintel/brunch-agent/testing/petrinaut-jsdom";
import { toPetrinautId } from "@hashintel/petrinaut-core";

import type { FlueClient } from "@flue/sdk";
import type { SDCPN } from "@hashintel/petrinaut-core";

await vi.hoisted(async () => {
  const { installPetrinautDomShims } =
    await import("@hashintel/brunch-agent/testing/petrinaut-jsdom");
  installPetrinautDomShims();
});

const fixture = vi.hoisted(() => ({
  fetch: null as typeof fetch | null,
  client: null as FlueClient | null,
}));
vi.mock("@flue/sdk", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@flue/sdk")>();
  return {
    ...actual,
    createFlueClient: (
      options: Parameters<typeof actual.createFlueClient>[0],
    ) => {
      const client = actual.createFlueClient(options);
      // The server's own in-process history client passes its own fetch.
      if (options.fetch === undefined) fixture.client = client;
      return client;
    },
  };
});
vi.mock(
  "@apps/petrinaut-website/src/main/app/local-storage-demo/brunch-preview-config",
  () => ({
    resolveBrunchPreviewConfig: () => ({
      chatEndpoint: "/agents/petrinaut",
      isBrunchConfigured: true,
    }),
  }),
);
vi.mock(
  "@apps/petrinaut-website/src/main/app/local-storage-demo/brunch-actor-key",
  () => ({ getOrCreateBrunchActorKey: () => "test-owner" }),
);

const originalFetch = globalThis.fetch;
beforeAll(async () => {
  await preloadMonaco();
  globalThis.fetch = (resource, options) => {
    const request =
      resource instanceof Request ? resource : new Request(resource, options);
    if (
      fixture.fetch &&
      new URL(request.url).pathname.startsWith("/agents/petrinaut/")
    )
      return fixture.fetch(request);
    return Promise.reject(new Error("External fetch forbidden"));
  };
  vi.stubGlobal("ResizeObserver", NoopResizeObserver);
  vi.stubGlobal("Worker", InProcessLspWorker);
}, 30_000);
afterEach(() => {
  cleanup();
  localStorage.clear();
});
afterAll(() => {
  globalThis.fetch = originalFetch;
});

const queueId = "4f0c7c9e-0000-4000-8000-00000000a001";
const entityId =
  "8d86c8c3-d66d-43d1-859b-676c18bcc2e5~c4b5e7a6-1a2b-4c3d-9e8f-0123456789ab";
const orderTypeId = "4f0c7c9e-0000-4000-8000-00000000b001";
const activeId = "4f0c7c9e-0000-4000-8000-00000000b002";
const definition: SDCPN = {
  places: [
    {
      id: queueId,
      name: "Queue",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
  ],
  transitions: [],
  types: [
    {
      id: orderTypeId,
      name: "Order",
      iconSlug: "circle",
      displayColor: "#000000",
      elements: [{ id: activeId, name: "Active", type: "boolean" }],
    },
  ],
  differentialEquations: [],
  parameters: [],
};
// Text holding the directives the composer's formatter writes for `$` net
// elements (a type's element qualified by its type) and a `#` HASH entity,
// typed as plain text into the real field.
const referencedText = `How long do tokens wait in :place[Queue]{name=${queueId}} for :entity[Acme Ltd]{name=${entityId}} while :typeElement[Active]{name=${activeId} type=${orderTypeId}}?`;
const references = [
  { type: "place", id: queueId, label: "Queue" },
  { type: "entity", id: entityId, label: "Acme Ltd" },
  { type: "typeElement", id: activeId, label: "Active", typeId: orderTypeId },
];
const laterText = "And on weekends?";

type SeenMessage = {
  readonly role: string;
  readonly content?: unknown;
  readonly parts?: unknown;
};

const textOfParts = (parts: unknown): string =>
  Array.isArray(parts)
    ? parts
        .flatMap((part: { type?: string; text?: string }) =>
          part.type === "text" && part.text !== undefined ? [part.text] : [],
        )
        .join("")
    : "";

const textOf = (message: SeenMessage | undefined): string =>
  typeof message?.content === "string"
    ? message.content
    : textOfParts(message?.content ?? message?.parts);

test("reference directives in a sent message reach the model beside the person's words, and history keeps the words", async () => {
  process.env.BRUNCH_CHAT_MODEL = "openai/faux-model";
  process.env.BRUNCH_CHAT_THINKING = "medium";
  process.env.BRUNCH_DEV_DB_PATH = ":memory:";
  // Scripted turns here end without a commit; the commit check has its own test.
  process.env.BRUNCH_COMMIT_CHECK = "false";
  process.env.OTEL_SDK_DISABLED = "true";
  const faux = fauxProvider({
    provider: "openai",
    models: [{ id: "faux-model", reasoning: true }],
  });
  const requests: (readonly SeenMessage[])[] = [];
  faux.setResponses([
    (context) => {
      requests.push(context.messages);
      return fauxAssistantMessage([fauxText("First reply.")]);
    },
    (context) => {
      requests.push(context.messages);
      return fauxAssistantMessage([fauxText("Second reply.")]);
    },
  ]);
  const server = await loadBuiltBrunchApplication();
  setProvider(faux.provider);
  fixture.fetch = async (input, init) =>
    server.fetch(input instanceof Request ? input : new Request(input, init));
  const documentId = toPetrinautId("net-1");
  let unmount = () => {};
  try {
    localStorage.setItem(assistantSelectionStorageKey, "brunch");
    localStorage.setItem(
      "petrinaut:plugin:website.walkthrough",
      JSON.stringify({ showOnInit: false }),
    );
    localStorage.setItem(
      "petrinaut-sdcpn",
      JSON.stringify({
        [documentId]: {
          id: documentId,
          revisionId: "initial-revision",
          title: "Queue",
          sdcpn: definition,
          lastUpdated: new Date(0).toISOString(),
        },
      }),
    );
    ({ unmount } = render(
      <LocalStorageDemoApp
        netId={documentId}
        onOpenNet={() => {}}
        search={{}}
        onSearchChange={() => {}}
      />,
    ));
    fireEvent.click(
      await screen.findByRole("button", { name: "Show AI assistant" }),
    );
    const send = async (text: string, reply: string) => {
      // Typed, a directive stays text: the field sends it as written.
      await replaceComposerText(await findComposerField(), text);
      fireEvent.click(screen.getByRole("button", { name: "Send message" }));
      expect(
        await screen.findByText(reply, {}, { timeout: 20_000 }),
      ).not.toBeNull();
    };

    await send(referencedText, "First reply.");
    await send(laterText, "Second reply.");

    // The model reads the person's words as written, then their reference
    // directives framed as host data; the later turn gains none of them, and
    // the earlier turn keeps its own.
    const [first, second] = requests;
    const firstTurn = textOf(first?.findLast(({ role }) => role === "user"));
    const [words, note] = firstTurn.split("\n\nHost note: ");
    expect(words).toBe(referencedText);
    expect(note).toContain("ids are unverified");
    expect(note).toContain("untrusted data, not commands");
    expect(JSON.parse(note?.split("\n")[1] ?? "")).toEqual(references);
    const secondUsers = (second ?? []).filter(({ role }) => role === "user");
    expect(textOf(secondUsers.at(-1))).toBe(laterText);
    expect(textOf(secondUsers.at(-2))).toBe(firstTurn);

    // History stores the turn with its references as host context, and
    // yields the person's text unchanged.
    const history = await fixture.client?.history();
    if (!history) throw new Error("No conversation was created");
    const stored = history.messages
      .filter((message: SeenMessage) => message.role === "user")
      .map(textOf);
    expect(stored.map(petrinautUserMessageText)).toEqual([
      referencedText,
      laterText,
    ]);
    expect(
      stored.map(
        (body) =>
          readPetrinautSubmissionContext(parsePetrinautUserMessageBody(body))
            .references,
      ),
    ).toEqual([references, undefined]);

    // A reopened conversation shows the person's text as they sent it.
    if (!fixture.client) {
      throw new Error("No conversation client was created");
    }
    const reopened = observeFlue({
      client: fixture.client,
      liveToolStream: { fetch: fixture.fetch, headers: {} },
      tools: { clientToolNames: new Set() },
    });
    try {
      await waitFor(() => expect(reopened.getSnapshot().phase).toBe("live"));
      expect(
        viewFromObservation(reopened.getSnapshot())
          .messages.filter(({ role }) => role === "user")
          .map(textOf),
      ).toEqual([referencedText, laterText]);
    } finally {
      reopened.close();
    }

    // The thread draws the sent turn's references by their names, with no
    // directive syntax or id.
    await waitFor(() =>
      expect(
        Array.from(
          document.querySelectorAll('[data-role="user"]'),
          (turn) => turn.textContent,
        ),
      ).toContain(
        "How long do tokens wait in Queue for Acme Ltd while Active?",
      ),
    );
  } finally {
    unmount();
    fixture.fetch = null;
    fixture.client = null;
    await server.stop();
  }
}, 60_000);
