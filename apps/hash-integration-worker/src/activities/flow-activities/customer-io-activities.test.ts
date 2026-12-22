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

vi.mock("@temporalio/activity", () => ({
  Context: { current: () => ({ log: { warn: vi.fn() } }) },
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

const { findPeopleAction, getPersonAction } =
  createCustomerIoActivities(withVault);

beforeAll(() => {
  vi.stubGlobal("fetch", fetchMock);
});

beforeEach(() => {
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
  status: Awaited<ReturnType<typeof getPerson | typeof findPeople>>,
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
