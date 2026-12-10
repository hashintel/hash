import { afterEach, expect, test, vi } from "vitest";

import { createHashDraftReadingsRequest } from "./brunch-hash-draft-readings";

const fetchMock = vi.fn<typeof fetch>();
vi.stubGlobal("fetch", fetchMock);

afterEach(() => {
  fetchMock.mockReset();
});

const readings = {
  ambiguities: [
    {
      quote: "repair",
      readings: ["the 12-hour repair alone", "the repair and its recovery"],
    },
  ],
};

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

test("the request posts only the draft to Brunch's draft-readings route with the person's HASH session cookie, cancelled through the given signal", async () => {
  fetchMock.mockResolvedValue(jsonResponse(200, readings));
  const signal = new AbortController().signal;
  const request = createHashDraftReadingsRequest("https://brunch.example");

  await expect(
    request({ draft: "Model the repair as one step." }, signal),
  ).resolves.toEqual(readings);

  expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
    "https://brunch.example/agents/hash/draft-readings",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ draft: "Model the repair as one step." }),
      credentials: "include",
      signal,
    },
  );
});

test("only the draft is sent, whatever else the input object carries", async () => {
  fetchMock.mockResolvedValue(jsonResponse(200, { ambiguities: [] }));
  const input = { draft: "As typed", conversationId: "c-1" };
  await expect(
    createHashDraftReadingsRequest("https://brunch.example")(
      input,
      new AbortController().signal,
    ),
  ).resolves.toEqual({ ambiguities: [] });
  expect(fetchMock.mock.lastCall?.[1]?.body).toBe('{"draft":"As typed"}');
});

test("a refused or failed request rejects with its status, never with the draft's words, and is not read as nothing to ask about", async () => {
  const request = createHashDraftReadingsRequest("https://brunch.example");
  for (const status of [401, 429, 502]) {
    fetchMock.mockResolvedValueOnce(jsonResponse(status, { ambiguities: [] }));
    const failure = request(
      { draft: "secret words" },
      new AbortController().signal,
    );
    await expect(failure).rejects.toThrow(`status ${status}`);
    await expect(failure).rejects.not.toThrow("secret words");
  }
});

test("an answer that isn't readings rejects", async () => {
  fetchMock.mockResolvedValue(jsonResponse(200, { ambiguities: "none" }));
  await expect(
    createHashDraftReadingsRequest("https://brunch.example")(
      { draft: "A draft" },
      new AbortController().signal,
    ),
  ).rejects.toThrow();
});

test("a cancelled request rejects", async () => {
  const controller = new AbortController();
  fetchMock.mockImplementation((_input, init) =>
    Promise.reject(init?.signal?.reason as Error),
  );
  controller.abort();
  await expect(
    createHashDraftReadingsRequest("https://brunch.example")(
      { draft: "A draft" },
      controller.signal,
    ),
  ).rejects.toThrow();
});
