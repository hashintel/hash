import { afterEach, expect, test, vi } from "vitest";

import { requestEdit } from "./request-edit";

import type { AssistantEditRequest } from "@hashintel/petrinaut/ui/plugin";

const requestOf = (
  overrides: Partial<AssistantEditRequest> = {},
): AssistantEditRequest => ({
  instruction: "Twice a second",
  text: "return 1;",
  selection: null,
  target: { language: "typescript", label: "Firing rate" },
  guidance: "A rate is a number of firings a second.",
  problems: [],
  previous: [],
  signal: new AbortController().signal,
  ...overrides,
});

const answerWith = (body: unknown, status = 200) => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValue(Response.json(body, { status }));
  vi.stubGlobal("fetch", fetch);
  return fetch;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

test("the request goes to the endpoint as the guidance and the exchange so far", async () => {
  const fetch = answerWith({
    kind: "edit",
    text: "return 2;",
    note: "Doubled.",
  });
  const signal = new AbortController().signal;

  const reply = await requestEdit(
    "/api/edit",
    requestOf({
      signal,
      previous: [
        { text: "return two;", problems: ["Cannot find name 'two'."] },
      ],
    }),
  );

  expect(reply).toEqual({ kind: "edit", text: "return 2;", note: "Doubled." });
  const [endpoint, init] = fetch.mock.calls[0] ?? [];
  expect(endpoint).toBe("/api/edit");
  expect(init?.method).toBe("POST");
  expect(init?.signal).toBe(signal);
  const sent = JSON.parse(
    typeof init?.body === "string" ? init.body : "{}",
  ) as {
    guidance: string;
    messages: { role: string; content: string }[];
  };
  expect(sent.guidance).toBe("A rate is a number of firings a second.");
  expect(sent.messages.map(({ role }) => role)).toEqual([
    "user",
    "assistant",
    "user",
  ]);
  expect(sent.messages[0]?.content).toContain("Twice a second");
  expect(sent.messages[1]?.content).toBe("return two;");
  expect(sent.messages[2]?.content).toContain("Cannot find name 'two'.");
});

test("a declined answer keeps its reason and drops its text", async () => {
  answerWith({ kind: "declined", text: "", note: "A rate is no place." });

  await expect(requestEdit("/api/edit", requestOf())).resolves.toEqual({
    kind: "declined",
    note: "A rate is no place.",
  });
});

test("a failure says what the user can read", async () => {
  answerWith({ error: "Rate limit exceeded" }, 429);
  await expect(requestEdit("/api/edit", requestOf())).rejects.toThrow(
    "Petrinaut AI has too many requests. Try again in a minute.",
  );

  answerWith({ error: "The model did not answer" }, 502);
  await expect(requestEdit("/api/edit", requestOf())).rejects.toThrow(
    "Petrinaut AI could not answer: The model did not answer.",
  );

  answerWith({ kind: "edit" });
  await expect(requestEdit("/api/edit", requestOf())).rejects.toThrow(
    "Petrinaut AI answered in a form the editor cannot read.",
  );

  vi.stubGlobal(
    "fetch",
    vi
      .fn<typeof globalThis.fetch>()
      .mockRejectedValue(new TypeError("offline")),
  );
  await expect(requestEdit("/api/edit", requestOf())).rejects.toThrow(
    "Petrinaut AI could not be reached.",
  );
});

test("a stopped request throws what its signal was aborted with", async () => {
  const controller = new AbortController();
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof globalThis.fetch>((_input, init) => {
      controller.abort(new Error("stopped by the user"));
      return Promise.reject(init?.signal?.reason as Error);
    }),
  );

  await expect(
    requestEdit("/api/edit", requestOf({ signal: controller.signal })),
  ).rejects.toThrow("stopped by the user");
});
