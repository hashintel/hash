import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { getCustomerIoConnection } from "@local/hash-backend-utils/integrations/customer-io-integration";
import { evaluateFilter } from "@local/hash-isomorphic-utils/flows/evaluate-filter";
import { StatusCode } from "@local/status";

import { createCustomerIoActivities } from "./customer-io-activities.js";

import type { CustomerIoServices } from "./customer-io-activities/shared/run-with-customer-io.js";
import type { CustomerIoConnection } from "@local/hash-backend-utils/integrations/customer-io-integration";
import type { PersonAttributes } from "@local/hash-isomorphic-utils/flows/person-attributes";
import type { PersonFilter } from "@local/hash-isomorphic-utils/flows/person-filter";
import type { StepInput } from "@local/hash-isomorphic-utils/flows/types";

vi.mock(
  "@local/hash-backend-utils/integrations/customer-io-integration",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    getCustomerIoConnection: vi.fn(),
  }),
);

vi.mock("./shared/get-integration-flow-context.js", () => ({
  getFlowContext: () =>
    Promise.resolve({ userAuthentication: { actorId: "flow-user" } }),
}));

/** When the activity was first scheduled, which Temporal gives every attempt of it. */
const scheduled = { timestampMs: 1_765_800_000_250 };

let cancellation: AbortController;
const heartbeat = vi.fn();

vi.mock("@temporalio/activity", () => ({
  Context: {
    current: () => ({
      cancellationSignal: cancellation.signal,
      heartbeat,
      log: { warn: vi.fn() },
      info: { scheduledTimestampMs: scheduled.timestampMs },
    }),
  },
}));

const connected = vi.mocked(getCustomerIoConnection);

const fetchMock = vi.fn<typeof fetch>();

const reply = (status: number, body: unknown) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

const usConnection: CustomerIoConnection = {
  privateKey: "sk_us_user",
  workspace: { id: 9, name: "Example", region: "us" },
};

const withVault = {
  graphApiClient: {},
  vaultClient: {},
} as CustomerIoServices;

const { findPeopleAction, getPersonAction, updatePersonAction } =
  createCustomerIoActivities(withVault);

beforeAll(() => {
  vi.stubGlobal("fetch", fetchMock);
});

beforeEach(() => {
  cancellation = new AbortController();
  heartbeat.mockClear();
  connected.mockResolvedValue(usConnection);
});

afterEach(() => {
  fetchMock.mockReset();
  connected.mockReset();
});

const segmentFilter: PersonFilter = {
  match: "all",
  conditions: [{ kind: "segment", segmentId: 3, operator: "inSegment" }],
};

const findPeople = (limit: number, filter = segmentFilter) =>
  findPeopleAction({
    inputs: [
      { inputName: "filter", payload: { kind: "PersonFilter", value: filter } },
      { inputName: "limit", payload: { kind: "Number", value: limit } },
    ],
  });

const getPerson = (person: string, attributes?: string[]) =>
  getPersonAction({
    inputs: [
      { inputName: "person", payload: { kind: "Text", value: person } },
      ...(attributes
        ? [
            {
              inputName: "attributes",
              payload: { kind: "Text", value: attributes },
            } satisfies StepInput,
          ]
        : []),
    ],
  });

const outputsOf = (
  status: Awaited<
    ReturnType<typeof getPerson | typeof findPeople | typeof updatePersonAction>
  >,
) =>
  Object.fromEntries(
    (status.contents[0]?.outputs ?? []).map(({ outputName, payload }) => [
      outputName,
      payload.value,
    ]),
  );

describe("findPeopleAction", () => {
  it("searches the workspace the user the flow runs as connected, with their key", async () => {
    fetchMock.mockReturnValue(
      reply(200, {
        identifiers: [{ cio_id: "b1", email: "ada@example.com", id: "1" }],
        next: "MDox",
      }),
    );

    const status = await findPeople(1);

    expect(connected).toHaveBeenCalledWith({
      ...withVault,
      userAccountId: "flow-user",
    });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.customer.io/v1/customers?limit=1");
    expect(new Headers(init?.headers).get("authorization")).toBe(
      "Bearer sk_us_user",
    );
    expect(status.code).toBe(StatusCode.Ok);
    expect(outputsOf(status)).toEqual({ people: ["b1"], hasMore: true });
  });

  it("returns no people, and no more, when no one matches", async () => {
    fetchMock.mockReturnValue(reply(200, { identifiers: [], next: "" }));

    expect(outputsOf(await findPeople(50))).toEqual({
      people: [],
      hasMore: false,
    });
  });

  it.each([0, 1001, 2.5])(
    "fails for a limit of %d, without searching",
    async (limit) => {
      const status = await findPeople(limit);

      expect(status).toMatchObject({
        code: StatusCode.InvalidArgument,
        message: "The limit must be a whole number from 1 to 1,000.",
      });
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("fails until the user connects Customer.io, without searching", async () => {
    connected.mockResolvedValue(null);

    const status = await findPeople(50);

    expect(status.code).toBe(StatusCode.FailedPrecondition);
    expect(status.message).toContain("Settings > Integrations");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fails on a worker without Vault, without reading the connection", async () => {
    const status = await createCustomerIoActivities({
      ...withVault,
      vaultClient: undefined,
    }).findPeopleAction({
      inputs: [
        {
          inputName: "filter",
          payload: { kind: "PersonFilter", value: segmentFilter },
        },
        { inputName: "limit", payload: { kind: "Number", value: 50 } },
      ],
    });

    expect(status).toMatchObject({ code: StatusCode.FailedPrecondition });
    expect(status.message).toContain("no access to Vault");
    expect(connected).not.toHaveBeenCalled();
  });

  it("fails as unavailable when the connection can't be read, keeping the cause out of the message", async () => {
    connected.mockRejectedValue(new Error("Vault is sealed"));

    const status = await findPeople(50);

    expect(status.code).toBe(StatusCode.Unavailable);
    expect(status.message).not.toContain("Vault is sealed");
  });
});

describe("getPersonAction", () => {
  const person = {
    customer: {
      attributes: {
        cio_id: "b1",
        email: "ada@example.com",
        title: "Founder",
        enriched_at: "1765800000",
        notes: "Line one\nLine two",
      },
      identifiers: { cio_id: "b1", email: "ada@example.com", id: "1" },
      unsubscribed: true,
    },
  };

  it("returns only the attributes asked for that the person has, in the order asked", async () => {
    fetchMock.mockReturnValue(reply(200, person));

    const status = await getPerson(" b1 ", [
      "enriched_at",
      "lead_tier",
      " title ",
      "notes",
      "title",
    ]);

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "https://api.customer.io/v1/customers/b1/attributes?id_type=cio_id",
    );
    expect(outputsOf(status)).toEqual({
      found: true,
      email: "ada@example.com",
      unsubscribed: true,
      attributes:
        'enriched_at: 1765800000\ntitle: Founder\nnotes: "Line one\\nLine two"',
    });
  });

  it("returns empty attributes, which If's Is empty matches, when the person has none of them", async () => {
    fetchMock.mockReturnValue(reply(200, person));

    const { attributes } = outputsOf(
      await getPerson("b1", ["demo_offered_at"]),
    );

    expect(attributes).toBe("");
    expect(
      evaluateFilter({
        value: { kind: "Text", value: attributes },
        condition: { operator: "isEmpty" },
      }),
    ).toEqual({ status: "success", branch: "matched" });
  });

  it("returns empty attributes when none are asked for", async () => {
    fetchMock.mockReturnValue(reply(200, person));

    expect(outputsOf(await getPerson("b1"))).toMatchObject({
      found: true,
      attributes: "",
    });
  });

  it("succeeds with found false, and nothing else, for a person who doesn't exist", async () => {
    fetchMock.mockReturnValue(
      reply(404, { errors: [{ detail: "Not found" }] }),
    );

    const status = await getPerson("b404", ["title"]);

    expect(status.code).toBe(StatusCode.Ok);
    expect(outputsOf(status)).toEqual({ found: false });
  });

  it.each(["", "b1/../segments"])(
    "fails for the ID %j, without reading anyone",
    async (id) => {
      const status = await getPerson(id);

      expect(status.code).toBe(StatusCode.InvalidArgument);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("fails when Customer.io refuses the key", async () => {
    fetchMock.mockReturnValue(
      reply(403, { meta: { error: "Key can't read customers" } }),
    );

    await expect(getPerson("b1")).resolves.toMatchObject({
      code: StatusCode.FailedPrecondition,
      message: "Customer.io replied with HTTP 403: Key can't read customers",
    });
  });
});

describe("updatePersonAction", () => {
  /** In Unix seconds, as the stamp and `_timestamp` give it. */
  const scheduledSeconds = 1_765_800_000;

  const updatePerson = ({
    person = "a3000001",
    attributes,
    stamp,
  }: {
    person?: string;
    attributes?: Record<string, PersonAttributes[string] | null>;
    stamp?: string;
  }) =>
    updatePersonAction({
      inputs: [
        { inputName: "person", payload: { kind: "Text", value: person } },
        ...(attributes
          ? [
              {
                inputName: "attributes",
                payload: { kind: "PersonAttributes", value: attributes },
              } satisfies StepInput,
            ]
          : []),
        ...(stamp
          ? [
              {
                inputName: "stamp",
                payload: { kind: "Text", value: stamp },
              } satisfies StepInput,
            ]
          : []),
      ],
    });

  const sentBodies = () =>
    fetchMock.mock.calls.map(
      ([, init]) => JSON.parse(init?.body as string) as unknown,
    );

  it("saves a partial Clay result, leaving out empty text and keeping 0 and false, and stamps it", async () => {
    fetchMock.mockReturnValue(reply(200, {}));

    /* What Update person is given after Enrich person found a title, an empty domain and nothing else. */
    const status = await updatePerson({
      attributes: {
        title: "Founder",
        company_domain: "",
        missing_title: null,
        employee_count: 0,
        is_customer: false,
      },
      stamp: "enriched_at",
    });

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "https://track.customer.io/api/v1/customers/cio_a3000001",
    );
    expect(sentBodies()).toEqual([
      {
        title: "Founder",
        employee_count: 0,
        is_customer: false,
        enriched_at: scheduledSeconds,
        _update: true,
        _timestamp: scheduledSeconds,
      },
    ]);
    expect(status.code).toBe(StatusCode.Ok);
    expect(outputsOf(status)).toEqual({ person: "a3000001" });
  });

  it("stamps the field alone when there's nothing else to save", async () => {
    fetchMock.mockReturnValue(reply(200, {}));

    await updatePerson({ attributes: { title: "" }, stamp: "processed_at" });

    expect(sentBodies()).toEqual([
      {
        processed_at: scheduledSeconds,
        _update: true,
        _timestamp: scheduledSeconds,
      },
    ]);
  });

  it("sends nothing, and succeeds, when there's nothing to save and no stamp", async () => {
    connected.mockResolvedValue(null);
    const status = await updatePerson({ attributes: { title: "" } });
    expect(connected).not.toHaveBeenCalled();

    expect(status.code).toBe(StatusCode.Ok);
    expect(outputsOf(status)).toEqual({ person: "a3000001" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("succeeds for a person who doesn't exist, as Customer.io accepts the update without creating them", async () => {
    fetchMock.mockReturnValue(reply(200, {}));

    const status = await updatePerson({
      person: "b404",
      attributes: { title: "Founder" },
    });

    expect(status.code).toBe(StatusCode.Ok);
    expect(outputsOf(status)).toEqual({ person: "b404" });
    expect(sentBodies()[0]).toMatchObject({ _update: true });
  });

  it("cancels the retry wait without sending another update", async () => {
    vi.useFakeTimers();
    try {
      fetchMock.mockImplementation(() =>
        Promise.resolve(
          new Response("{}", { status: 429, headers: { "retry-after": "20" } }),
        ),
      );
      const attempt = updatePerson({ attributes: { title: "Founder" } });
      const stopped = expect(attempt).rejects.toThrow("run stopped");
      await vi.advanceTimersByTimeAsync(4_000);
      expect(heartbeat.mock.calls.length).toBeGreaterThan(1);
      cancellation.abort(new Error("run stopped"));
      await stopped;
      await vi.advanceTimersByTimeAsync(30_000);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("sends the first attempt's time again when Temporal retries the step later", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(scheduledSeconds * 1_000);
    fetchMock.mockImplementation(() => reply(503, {}));

    const firstAttempt = expect(
      updatePerson({
        attributes: { title: "Founder" },
        stamp: "enriched_at",
      }),
    ).rejects.toThrow("HTTP 503");
    await vi.advanceTimersByTimeAsync(60_000);
    await firstAttempt;

    const firstAttemptBodies = sentBodies();

    vi.setSystemTime((scheduledSeconds + 600) * 1_000);
    fetchMock.mockReset();
    fetchMock.mockReturnValue(reply(200, {}));

    const secondAttempt = await updatePerson({
      attributes: { title: "Founder" },
      stamp: "enriched_at",
    });
    vi.useRealTimers();

    expect(secondAttempt.code).toBe(StatusCode.Ok);
    expect(firstAttemptBodies).toHaveLength(5);
    expect(sentBodies()).toEqual([firstAttemptBodies[0]]);
    expect(firstAttemptBodies[0]).toEqual({
      title: "Founder",
      enriched_at: scheduledSeconds,
      _update: true,
      _timestamp: scheduledSeconds,
    });
  });

  it("fails the whole write, naming each attribute over 1,000 bytes", async () => {
    const status = await updatePerson({
      /* 501 characters, but 1,002 bytes. */
      attributes: {
        title: "Founder",
        bio: "é".repeat(501),
        notes: "x".repeat(1_000),
      },
      stamp: "enriched_at",
    });

    expect(status).toMatchObject({
      code: StatusCode.InvalidArgument,
      message:
        'Nothing was saved, as "bio" is longer than Customer.io\'s 1,000 bytes.',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    [{ attributes: { score: 0 }, stamp: "score" }],
    [{ attributes: { email: "eve@example.com" } }],
    [{ attributes: { cio_id: "b2" } }],
    [{ attributes: { title: "Founder" }, stamp: "_timestamp" }],
  ])(
    "refuses an identity or reserved attribute a definition slipped through, without sending anything: %j",
    async (inputs) => {
      const status = await updatePerson(inputs);

      expect(status.code).toBe(StatusCode.InvalidArgument);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it.each(["", "a300/../segments"])(
    "fails for the ID %j, without sending anything",
    async (person) => {
      const status = await updatePerson({
        person,
        attributes: { title: "Founder" },
      });

      expect(status.code).toBe(StatusCode.InvalidArgument);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );
});
