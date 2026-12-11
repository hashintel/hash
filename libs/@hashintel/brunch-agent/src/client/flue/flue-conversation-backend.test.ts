import { FlueApiError } from "@flue/sdk";
import { expect, test, vi } from "vitest";

import { ConversationSendRefusal } from "../conversation/send-refusal";
import { createFlueConversationBackend } from "./flue-conversation-backend";

import type { ConversationSend } from "../conversation/reduce-conversation";
import type {
  AgentConversationObservationSnapshot,
  FlueClient,
} from "@flue/sdk";
import type { PetrinautSubmissionContext } from "@hashintel/brunch-agent";

type Observation = ReturnType<FlueClient["observe"]>;

/** A Flue client whose observation stays in `phase` and whose `send` does what the test says. */
const fakeClient = (
  phase: AgentConversationObservationSnapshot["phase"],
  send: FlueClient["send"],
  conversation?: AgentConversationObservationSnapshot["conversation"],
) => {
  const snapshot: AgentConversationObservationSnapshot = {
    conversation,
    offset: undefined,
    phase,
    error: undefined,
  };
  const refresh = vi.fn();
  const observation = {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    refresh,
    close: () => {},
  } as unknown as Observation;
  const sendMock = vi.fn(send);
  const abort = vi.fn<FlueClient["abort"]>(async () => ({ aborted: true }));
  const client = {
    url: "http://brunch.test/agents/petrinaut/instance",
    observe: () => observation,
    send: sendMock,
    abort,
  } as unknown as FlueClient;
  return { client, refresh, send: sendMock, abort };
};

const backendFor = (client: FlueClient) =>
  createFlueConversationBackend({
    client,
    liveToolStream: { headers: {} },
    tools: { clientToolNames: new Set() },
    actorKey: "owner",
    binding: { conversationId: "conversation-1", documentId: "document-1" },
    browserCalls: {
      metadataFor: () => undefined,
      prepareInput: () => {},
      admit: async () => ({ admitted: true }),
      acceptsRevision: () => true,
    },
  });

const send: ConversationSend<PetrinautSubmissionContext> = {
  messageId: "page-1",
  text: "Read the net.",
  context: undefined,
  state: "sending",
};

const admitted: FlueClient["send"] = async () => ({
  streamUrl: "http://brunch.test/stream",
  offset: "-1",
  submissionId: "submission-1",
  uid: "instance",
  deduplicated: false,
});

const refusalOf = async (submission: Promise<unknown>) => {
  const error = await submission.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(ConversationSendRefusal);
  return error as ConversationSendRefusal;
};

test("a send resolves on admission with its submission, under the chat transport's delivery key", async () => {
  const { client, send: clientSend } = fakeClient("absent", admitted);
  const backend = backendFor(client);
  await expect(backend.submit(send)).resolves.toEqual({
    submissionId: "submission-1",
  });
  expect(clientSend).toHaveBeenCalledWith({
    idempotencyKey: "ai-sdk:user:page-1",
    message: { kind: "user", body: "Read the net." },
    initialData: {
      binding: { conversationId: "conversation-1", documentId: "document-1" },
    },
  });
  backend.close();
});

test("a send refused before admission is not admitted", async () => {
  const { client } = fakeClient("absent", async () => {
    throw new FlueApiError(400, "Rejected");
  });
  const refusal = await refusalOf(backendFor(client).submit(send));
  expect(refusal.reason).toBe("not-admitted");
  expect(refusal.cause).toMatchObject({
    name: "FlueChatAdmissionError",
    failure: { kind: "rejected", status: 400 },
  });
});

test.each([
  ["lost", new TypeError("fetch failed")],
  ["failed at a gateway", new FlueApiError(502, "Bad gateway")],
])("a send whose answer was %s is unconfirmed", async (_case, failure) => {
  const { client } = fakeClient("absent", async () => {
    throw failure;
  });
  const refusal = await refusalOf(backendFor(client).submit(send));
  expect(refusal.reason).toBe("unconfirmed");
  expect(refusal.cause).toMatchObject({ failure: { kind: "ambiguous" } });
});

test("a send whose delivery key already names a submission resolves with that submission", async () => {
  const { client } = fakeClient("absent", async () => {
    throw new FlueApiError(409, {
      error: {
        type: "submission_conflict",
        message: "The delivery key already names another payload.",
        meta: { submissionId: "submission-0" },
      },
    });
  });
  await expect(backendFor(client).submit(send)).resolves.toEqual({
    submissionId: "submission-0",
  });
});

test("a send whose delivery key would pass the server's limit is never sent", async () => {
  const { client, send: clientSend } = fakeClient("absent", admitted);
  const refusal = await refusalOf(
    backendFor(client).submit({ ...send, messageId: "x".repeat(250) }),
  );
  expect(refusal.reason).toBe("not-admitted");
  expect(clientSend).not.toHaveBeenCalled();
});

test.each(["absent", "loading"] as const)(
  "an admission refreshes the observation once while it holds no record (%s)",
  async (phase) => {
    const { client, refresh } = fakeClient(phase, admitted);
    await backendFor(client).submit(send);
    expect(refresh).toHaveBeenCalledOnce();
  },
);

test("an admission does not refresh an observation that holds a record", async () => {
  const { client, refresh } = fakeClient("live", admitted, {
    conversationId: "conversation-1",
    messages: [],
    settlements: [],
  });
  await backendFor(client).submit(send);
  expect(refresh).not.toHaveBeenCalled();
});

test("a refused send does not refresh the observation", async () => {
  const { client, refresh } = fakeClient("absent", async () => {
    throw new FlueApiError(400, "Rejected");
  });
  await refusalOf(backendFor(client).submit(send));
  expect(refresh).not.toHaveBeenCalled();
});

const wanted = { stillWanted: () => true };

test.each([
  [true, "stop-requested"],
  [false, "already-settled"],
] as const)(
  "a Stop is Flue's abort, answered %s as %s",
  async (aborted, result) => {
    const { client, abort } = fakeClient("live", admitted);
    abort.mockResolvedValueOnce({ aborted });
    await expect(backendFor(client).stop("submission-1", wanted)).resolves.toBe(
      result,
    );
    expect(abort).toHaveBeenCalledOnce();
  },
);

test("a Stop no longer wanted when it would go out is withdrawn without an abort", async () => {
  const { client, abort } = fakeClient("live", admitted);
  await expect(
    backendFor(client).stop("submission-1", { stillWanted: () => false }),
  ).resolves.toBe("withdrawn");
  expect(abort).not.toHaveBeenCalled();
});

test("a Stop waits for this page's send still being admitted, then checks it is still wanted", async () => {
  const admission =
    Promise.withResolvers<Awaited<ReturnType<FlueClient["send"]>>>();
  const { client, abort } = fakeClient("live", () => admission.promise);
  const backend = backendFor(client);
  const submitted = backend.submit(send);
  let answered = false;
  const checks: boolean[] = [];
  const stopped = backend.stop("submission-1", {
    stillWanted: () => {
      checks.push(answered);
      return true;
    },
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(checks).toEqual([]);
  expect(abort).not.toHaveBeenCalled();

  answered = true;
  admission.resolve(
    await admitted({ message: { kind: "user", body: "Read the net." } }),
  );
  await expect(stopped).resolves.toBe("stop-requested");
  await expect(submitted).resolves.toEqual({ submissionId: "submission-1" });
  expect(checks).toEqual([true]);
  expect(abort).toHaveBeenCalledOnce();
});

test("a Stop goes out after a refused send too", async () => {
  const admission =
    Promise.withResolvers<Awaited<ReturnType<FlueClient["send"]>>>();
  const { client, abort } = fakeClient("live", () => admission.promise);
  const backend = backendFor(client);
  const submitted = refusalOf(backend.submit(send));
  const stopped = backend.stop("submission-1", wanted);
  admission.reject(new FlueApiError(400, "Rejected"));
  await submitted;
  await expect(stopped).resolves.toBe("stop-requested");
  expect(abort).toHaveBeenCalledOnce();
});

test("a Stop whose abort fails rejects", async () => {
  const { client, abort } = fakeClient("live", admitted);
  const failure = new FlueApiError(500, "Unavailable");
  abort.mockRejectedValueOnce(failure);
  await expect(backendFor(client).stop("submission-1", wanted)).rejects.toBe(
    failure,
  );
});
