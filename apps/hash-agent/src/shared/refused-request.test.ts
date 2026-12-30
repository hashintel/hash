import {
  createModels,
  type SimpleStreamOptions,
  withClientIdentity,
} from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxProvider,
} from "@earendil-works/pi-ai/providers/faux";
import { expect, test } from "vitest";

import { refusedMessages, refusingModels } from "./refused-request.ts";

const identity = {
  version: "1",
  attribution: { name: "host", url: "https://host.test" },
};

test("a frozen collection is wrapped, a request passes with its own options, and only a refused one is kept from the provider", async () => {
  const faux = fauxProvider();
  const received: (SimpleStreamOptions | undefined)[] = [];
  faux.setResponses(
    Array.from({ length: 3 }, () => (_context, options) => {
      received.push(options);
      return fauxAssistantMessage("Answered.");
    }),
  );
  const collection = createModels();
  collection.setProvider(faux.provider);
  // Its methods are its own properties, so freezing it fixes each of them.
  const models = Object.freeze(withClientIdentity(collection, {}));
  const model = faux.getModel();
  const messages = [{ role: "user" as const, content: "Hello", timestamp: 0 }];
  const options = { sessionId: "session", maxTokens: 7 };

  // As a Harness wraps the models it is opened with.
  const wrapped = withClientIdentity(refusingModels(models), identity);
  expect(await wrapped.getAuth(model)).toEqual(await models.getAuth(model));
  for (const each of [withClientIdentity(models, identity), wrapped]) {
    const answer = each.streamSimple(model, { messages }, options);
    // oxlint-disable-next-line eslint/no-await-in-loop -- The two requests are compared in order.
    expect((await answer.result()).stopReason).toBe("stop");
  }
  expect(received).toHaveLength(2);
  expect(received[1]).toMatchObject({ ...options, identity });
  expect(received[1]).toEqual(received[0]);

  const refused = await wrapped
    .streamSimple(model, { messages: [...refusedMessages("unread")] }, options)
    .result();
  expect(refused.stopReason).toBe("error");
  expect(received).toHaveLength(2);

  expect(
    (await wrapped.completeSimple(model, { messages }, options)).stopReason,
  ).toBe("stop");
  expect(received).toHaveLength(3);
});

test("a mutable collection stays mutable through the wrapper", () => {
  const faux = fauxProvider();
  const models = createModels();
  const wrapped = refusingModels(models);
  if (!("setProvider" in wrapped)) {
    throw new Error("The wrapper lost `setProvider`.");
  }
  (wrapped as typeof models).setProvider(faux.provider);
  expect(models.getProvider(faux.provider.id)).toBe(faux.provider);
  expect(wrapped.getProvider(faux.provider.id)).toBe(faux.provider);
});
