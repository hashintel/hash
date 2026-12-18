import { readFileSync } from "node:fs";

import { afterEach, describe, expect, it, vi } from "vitest";

import { createCustomerIoClient, CustomerIoRequestError } from "./client.js";

import type { CustomerIoRegion } from "@local/hash-isomorphic-utils/customer-io-integration";
import type { PersonFilter } from "@local/hash-isomorphic-utils/flows/person-filter";

/** Replies in the shape Customer.io's API reference documents, with made-up people. */
const fixture = (name: string): unknown =>
  JSON.parse(
    readFileSync(
      new URL(`../../../tests/fixtures/customer-io/${name}`, import.meta.url),
      "utf8",
    ),
  );

const reply = (
  status: number,
  body: unknown,
  headers?: Record<string, string>,
) => new Response(JSON.stringify(body), { status, headers });

/** A client whose `fetch` answers with `replies` in order, and the requests it was sent. */
const clientWith = (
  replies: (Response | Error)[],
  region: CustomerIoRegion = "eu",
) => {
  const requests: { url: string; init: RequestInit | undefined }[] = [];

  const client = createCustomerIoClient({
    privateKey: `sk_${region}_test`,
    workspace: { id: 1, name: "Example", region },
    fetch: (input, init) => {
      requests.push({
        url:
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.href
              : input.url,
        init,
      });
      const next = replies.shift();
      if (next === undefined) {
        return Promise.reject(new Error("The stub has no reply left"));
      }
      return next instanceof Error
        ? Promise.reject(next)
        : Promise.resolve(next);
    },
  });

  return {
    client,
    requests,
    bodies: () =>
      requests.map(({ init }) => JSON.parse(init?.body as string) as unknown),
  };
};

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("searchPeople", () => {
  it.each<[string, PersonFilter, unknown]>([
    [
      "attributes alone, negating a missing attribute",
      {
        match: "all",
        conditions: [
          { kind: "attribute", attribute: "enriched_at", operator: "exists" },
          { kind: "attribute", attribute: "lead_tier", operator: "notExists" },
        ],
      },
      {
        and: [
          { attribute: { field: "enriched_at", operator: "exists" } },
          { not: { attribute: { field: "lead_tier", operator: "exists" } } },
        ],
      },
    ],
    [
      "a segment alone",
      {
        match: "any",
        conditions: [{ kind: "segment", segmentId: 12, operator: "inSegment" }],
      },
      { or: [{ segment: { id: 12 } }] },
    ],
    [
      "attributes and segments together, each negated on its own",
      {
        match: "any",
        conditions: [
          {
            kind: "attribute",
            attribute: "plan",
            operator: "equals",
            value: "pro",
          },
          {
            kind: "attribute",
            attribute: "country",
            operator: "notEquals",
            value: "GB",
          },
          { kind: "segment", segmentId: 7, operator: "notInSegment" },
        ],
      },
      {
        or: [
          { attribute: { field: "plan", operator: "eq", value: "pro" } },
          {
            not: {
              attribute: { field: "country", operator: "eq", value: "GB" },
            },
          },
          { not: { segment: { id: 7 } } },
        ],
      },
    ],
  ])("searches by %s", async (_, filter, expected) => {
    const { client, requests, bodies } = clientWith([
      reply(200, fixture("search-no-matches.json")),
    ]);

    await client.searchPeople({ filter, limit: 50 });

    expect(bodies()).toEqual([{ filter: expected }]);
    expect(requests[0]?.url).toBe(
      "https://api-eu.customer.io/v1/customers?limit=50",
    );
    expect(requests[0]?.init?.method).toBe("POST");
    expect(new Headers(requests[0]?.init?.headers).get("authorization")).toBe(
      "Bearer sk_eu_test",
    );
  });

  const filter: PersonFilter = {
    match: "all",
    conditions: [{ kind: "segment", segmentId: 1, operator: "inSegment" }],
  };

  it.each([
    [
      "the people on a page with a next cursor, and that more match",
      "search-first-page.json",
      { cioIds: ["a3000001", "a3000002"], hasMore: true },
    ],
    [
      "a person without an email or ID, and that no more match after the last page",
      "search-last-page.json",
      { cioIds: ["a3000003"], hasMore: false },
    ],
    [
      "no people when no one matches",
      "search-no-matches.json",
      { cioIds: [], hasMore: false },
    ],
  ])("returns %s", async (_, name, expected) => {
    const { client } = clientWith([reply(200, fixture(name))]);

    await expect(client.searchPeople({ filter, limit: 2 })).resolves.toEqual(
      expected,
    );
  });

  it.each(["", 1.5])("rejects an unusable Customer.io ID (%s)", async (id) => {
    const { client } = clientWith([
      reply(200, { identifiers: [{ cio_id: id }] }),
    ]);
    await expect(
      client.searchPeople({ filter, limit: 2 }),
    ).rejects.toMatchObject({ outcome: "unexpected" });
  });

  it("fails on a reply without identifiers, rather than reporting no one", async () => {
    const { client } = clientWith([reply(200, { ids: [1, 2] })]);

    await expect(
      client.searchPeople({ filter, limit: 2 }),
    ).rejects.toMatchObject({ outcome: "unexpected" });
  });
});

describe("getPerson", () => {
  it("reads the person by their cio_id, with their email and whether they unsubscribed", async () => {
    const { client, requests } = clientWith([
      reply(200, fixture("person-attributes.json")),
    ]);

    const person = await client.getPerson("a3000001");

    expect(requests[0]?.url).toBe(
      "https://api-eu.customer.io/v1/customers/a3000001/attributes?id_type=cio_id",
    );
    expect(person).toMatchObject({
      email: "ada@example.com",
      unsubscribed: false,
      attributes: { title: "Founder", lead_tier: "" },
    });
  });

  it("returns null for a person who doesn't exist", async () => {
    const { client } = clientWith([
      reply(404, fixture("person-not-found.json")),
    ]);

    await expect(client.getPerson("a3000009")).resolves.toBeNull();
  });

  it.each([
    [400, "Bad Request"],
    [401, "Unauthorized"],
    [403, "Forbidden"],
  ])("fails on HTTP %i without retrying", async (status) => {
    const { client, requests } = clientWith([
      reply(status, { meta: { error: "Nope" } }),
    ]);

    const error = await client
      .getPerson("a3000001")
      .catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(CustomerIoRequestError);
    expect(error).toMatchObject({
      outcome: "rejected",
      message: `Customer.io replied with HTTP ${status}: Nope`,
    });
    expect(requests).toHaveLength(1);
  });

  it("refuses an ID that isn't letters and digits without sending it", async () => {
    const { client, requests } = clientWith([]);

    await expect(client.getPerson("a300/../segments")).rejects.toMatchObject({
      outcome: "rejected",
    });
    expect(requests).toHaveLength(0);
  });
});

describe("updatePerson", () => {
  it("updates the person by their cio_id through the Track API, without creating anyone", async () => {
    const { client, requests, bodies } = clientWith([
      reply(200, fixture("track-update-accepted.json")),
    ]);

    await client.updatePerson({
      cioId: "a3000001",
      attributes: { title: "Founder", employees: 0, b2b: false },
      timestamp: 1_765_800_000,
    });

    expect(requests[0]?.url).toBe(
      "https://track-eu.customer.io/api/v1/customers/cio_a3000001",
    );
    expect(requests[0]?.init?.method).toBe("PUT");
    expect(new Headers(requests[0]?.init?.headers).get("authorization")).toBe(
      "Bearer sk_eu_test",
    );
    expect(bodies()).toEqual([
      {
        title: "Founder",
        employees: 0,
        b2b: false,
        _update: true,
        _timestamp: 1_765_800_000,
      },
    ]);
  });

  it.each<[CustomerIoRegion, string, string]>([
    ["us", "https://api.customer.io", "https://track.customer.io"],
    ["eu", "https://api-eu.customer.io", "https://track-eu.customer.io"],
  ])(
    "reads through the App API and writes through the Track API of the %s region",
    async (region, appHost, trackHost) => {
      const { client, requests } = clientWith(
        [
          reply(200, fixture("person-attributes.json")),
          reply(200, fixture("track-update-accepted.json")),
        ],
        region,
      );

      await client.getPerson("a3000001");
      await client.updatePerson({
        cioId: "a3000001",
        attributes: { title: "Founder" },
        timestamp: 1_765_800_000,
      });

      expect(requests.map(({ url }) => new URL(url).origin)).toEqual([
        appHost,
        trackHost,
      ]);
    },
  );

  it("sends the same update, with the same timestamp, after a server error or a dropped connection", async () => {
    vi.useFakeTimers();
    const { client, requests, bodies } = clientWith([
      reply(503, {}),
      new TypeError("fetch failed"),
      reply(200, fixture("track-update-accepted.json")),
    ]);

    const update = client.updatePerson({
      cioId: "a3000001",
      attributes: { enriched_at: 1_765_800_000 },
      timestamp: 1_765_800_000,
    });
    await vi.runAllTimersAsync();

    await expect(update).resolves.toBeUndefined();
    expect(requests).toHaveLength(3);
    expect(new Set(bodies().map((body) => JSON.stringify(body))).size).toBe(1);
  });

  it("refuses an ID that isn't letters and digits without sending it", async () => {
    const { client, requests } = clientWith([]);

    await expect(
      client.updatePerson({
        cioId: "a3000001?_update=false",
        attributes: {},
        timestamp: 1_765_800_000,
      }),
    ).rejects.toMatchObject({ outcome: "rejected" });
    expect(requests).toHaveLength(0);
  });
});

describe("retries", () => {
  it("waits the Retry-After a rate limit asks for before sending again", async () => {
    vi.useFakeTimers();
    const { client, requests } = clientWith([
      reply(429, {}, { "retry-after": "2" }),
      reply(200, fixture("person-attributes.json")),
    ]);

    const person = client.getPerson("a3000001");

    await vi.advanceTimersByTimeAsync(1_999);
    expect(requests).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(requests).toHaveLength(2);
    await expect(person).resolves.toMatchObject({ email: "ada@example.com" });
  });

  it("gives up after five attempts", async () => {
    vi.useFakeTimers();
    const { client, requests } = clientWith(
      Array.from({ length: 6 }, () => reply(429, {}, { "retry-after": "1" })),
    );

    const error = client
      .getPerson("a3000001")
      .catch((thrown: unknown) => thrown);
    await vi.runAllTimersAsync();

    await expect(error).resolves.toMatchObject({
      outcome: "unavailable",
      status: 429,
    });
    expect(requests).toHaveLength(5);
  });

  it("doesn't wait out a Retry-After of more than 30 seconds", async () => {
    const { client, requests } = clientWith([
      reply(429, {}, { "retry-after": "120" }),
    ]);

    await expect(client.getPerson("a3000001")).rejects.toMatchObject({
      outcome: "unavailable",
    });
    expect(requests).toHaveLength(1);
  });

  it("retries when a successful response body cannot be read", async () => {
    vi.useFakeTimers();
    const interrupted = reply(200, {});
    vi.spyOn(interrupted, "text").mockRejectedValue(
      new TypeError("Stream closed"),
    );
    const { client, requests } = clientWith([
      interrupted,
      reply(200, fixture("person-attributes.json")),
    ]);
    const result = client.getPerson("a3000001");
    await vi.runAllTimersAsync();
    await expect(result).resolves.toMatchObject({ email: "ada@example.com" });
    expect(requests).toHaveLength(2);
  });

  it("sends a search again after a server error or a dropped connection", async () => {
    vi.useFakeTimers();
    const { client, requests } = clientWith([
      reply(502, {}),
      new TypeError("fetch failed"),
      reply(200, fixture("search-first-page.json")),
    ]);

    const result = client.searchPeople({
      filter: {
        match: "all",
        conditions: [{ kind: "segment", segmentId: 1, operator: "inSegment" }],
      },
      limit: 2,
    });
    await vi.runAllTimersAsync();

    await expect(result).resolves.toMatchObject({ hasMore: true });
    expect(requests).toHaveLength(3);
  });
});
