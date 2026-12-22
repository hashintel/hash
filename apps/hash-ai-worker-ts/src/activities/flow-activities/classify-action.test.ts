import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  getStorageProvider,
  storePayload,
} from "@local/hash-backend-utils/flows/payload-storage";
import { getSimpleGraph } from "@local/hash-backend-utils/simplified-graph";
import { queryEntitySubgraph } from "@local/hash-graph-sdk/entity";
import { StatusCode } from "@local/status";

import { getDecision } from "../shared/get-decision.js";
import { classifyAction, maxClassifyCharacters } from "./classify-action.js";

import type { EntityId, WebId } from "@blockprotocol/type-system";
import type { FileStorageProvider } from "@local/hash-backend-utils/file-storage";
import type { Category } from "@local/hash-isomorphic-utils/flows/category";
import type {
  PayloadValue,
  StepInput,
} from "@local/hash-isomorphic-utils/flows/types";

const workflowId = "workflow";
const objects = new Map<string, string>();
const storageProvider = {
  uploadDirect: ({ key, body }: { key: string; body: string }) => {
    objects.set(key, body);
    return Promise.resolve();
  },
  downloadDirect: ({ key }: { key: string }) =>
    Promise.resolve(Buffer.from(objects.get(key) ?? "null")),
} as unknown as FileStorageProvider;

const webId = "00000000-0000-4000-8000-000000000001" as WebId;

vi.mock("../shared/graph-api-client.js", () => ({ graphApiClient: {} }));
vi.mock("../shared/get-flow-context.js", () => ({
  getFlowContext: () =>
    Promise.resolve({
      flowEntityId: "flow",
      workflowId,
      runId: "run",
      stepId: "classify",
      userAuthentication: { actorId: "user" },
      webId: "00000000-0000-4000-8000-000000000001",
    }),
}));
vi.mock(
  "@local/hash-backend-utils/flows/payload-storage",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    getStorageProvider: vi.fn(() => storageProvider),
  }),
);
vi.mock("@local/hash-graph-sdk/entity", () => ({
  queryEntitySubgraph: vi.fn(),
}));
vi.mock("@local/hash-backend-utils/simplified-graph", () => ({
  getSimpleGraph: vi.fn(),
}));
vi.mock("../shared/get-decision.js", () => ({ getDecision: vi.fn() }));

const entityIdOf = (index: number) =>
  `${webId}~00000000-0000-4000-8000-${String(index).padStart(12, "0")}` as EntityId;

/** Answers the graph query with these entities, each an Organization with a name unless given other properties. */
const mockGraph = (
  entityIds: EntityId[],
  propertiesOf: (entityId: EntityId) => object = (entityId) => ({
    Name: `Company ${entityId.slice(-2)}`,
  }),
) => {
  vi.mocked(queryEntitySubgraph).mockResolvedValueOnce({
    subgraph: { roots: entityIds.map((entityId) => ({ baseId: entityId })) },
  } as unknown as Awaited<ReturnType<typeof queryEntitySubgraph>>);

  vi.mocked(getSimpleGraph).mockReturnValueOnce({
    entities: entityIds.map((entityId) => ({
      entityId,
      entityTypes: ["Organization"],
      properties: propertiesOf(entityId) as Record<string, string>,
      links: [],
      draft: false,
      webUuid: webId,
    })),
    entityTypes: [],
  });
};

const categories: Category[] = [
  { name: "Person", description: "Someone's own address" },
  { name: "Organisation" },
  { name: "Other" },
];

const answerWith = (choice: string, confidence: number) =>
  vi.mocked(getDecision).mockResolvedValueOnce({
    status: "ok",
    choice,
    probabilities: [],
    confidence,
  });

const run = (params: {
  text?: string;
  entities?: PayloadValue<"EntityId", true>;
  entityProperties?: string;
  categories?: Category[];
  instructions?: string;
}) =>
  classifyAction({
    inputs: [
      ...(params.entityProperties === undefined
        ? []
        : [
            {
              inputName: "entityProperties",
              payload: {
                kind: "Text" as const,
                value: params.entityProperties,
              },
            },
          ]),
      ...(params.text === undefined
        ? []
        : [
            {
              inputName: "text",
              payload: { kind: "Text" as const, value: params.text },
            },
          ]),
      ...(params.entities === undefined
        ? []
        : [
            {
              inputName: "entities",
              payload: { kind: "EntityId" as const, value: params.entities },
            },
          ]),
      {
        inputName: "categories",
        payload: {
          kind: "Category",
          value: params.categories ?? categories,
        },
      },
      ...(params.instructions === undefined
        ? []
        : [
            {
              inputName: "instructions",
              payload: { kind: "Text" as const, value: params.instructions },
            },
          ]),
    ] satisfies StepInput[],
  });

/** What the decision model was first asked. */
const firstCall = () => vi.mocked(getDecision).mock.calls[0]![0];

describe("classifyAction", () => {
  beforeEach(() => {
    vi.mocked(getDecision).mockReset();
    vi.mocked(queryEntitySubgraph).mockReset();
    vi.mocked(getSimpleGraph).mockReset();
    vi.mocked(getStorageProvider).mockReset().mockReturnValue(storageProvider);
  });

  it("classifies text without configured storage, with the category and confidence", async () => {
    vi.mocked(getStorageProvider).mockImplementation(() => {
      throw new Error("Storage is not configured");
    });
    answerWith("Organisation", 0.82);

    expect(await run({ text: "ada@example.edu" })).toEqual({
      code: StatusCode.Ok,
      contents: [
        {
          outputs: [
            {
              outputName: "category",
              payload: { kind: "Text", value: "Organisation" },
            },
            {
              outputName: "confidence",
              payload: { kind: "Number", value: 0.82 },
            },
          ],
        },
      ],
    });

    expect(firstCall()).toEqual({
      input: "ada@example.edu",
      question: {
        instructions: "Which category does this text belong in?",
        options: [
          { value: "Person", description: "Someone's own address" },
          { value: "Organisation", description: undefined },
          { value: "Other", description: undefined },
        ],
      },
      actorId: "user",
    });
    expect(queryEntitySubgraph).not.toHaveBeenCalled();
  });

  it("asks for and outputs a category name without its surrounding spaces", async () => {
    /* The model picks one of the option values it was sent, as it would. */
    vi.mocked(getDecision).mockImplementationOnce(({ question }) =>
      Promise.resolve({
        status: "ok",
        choice: question.options[1]!.value,
        probabilities: [],
        confidence: 0.9,
      }),
    );

    expect(
      await run({
        text: "ada@example.edu",
        categories: [{ name: "Person" }, { name: " Organisation\t" }],
      }),
    ).toMatchObject({
      code: StatusCode.Ok,
      contents: [
        {
          outputs: [
            {
              outputName: "category",
              payload: { kind: "Text", value: "Organisation" },
            },
            { outputName: "confidence" },
          ],
        },
      ],
    });
    expect(firstCall().question.options.map(({ value }) => value)).toEqual([
      "Person",
      "Organisation",
    ]);
  });

  it("gives the model the instructions with its question", async () => {
    answerWith("Organisation", 0.9);

    await run({
      text: "ada@example.edu",
      instructions: "Treat .edu addresses as organisations",
    });

    expect(firstCall().question.instructions).toBe(
      "Which category does this text belong in?\n\nTreat .edu addresses as organisations",
    );
  });

  it("classifies the one entity a for-each item names, by its properties", async () => {
    const stored = await storePayload({
      storageProvider,
      workflowId,
      runId: "run",
      stepId: "query",
      outputName: "entities",
      kind: "EntityId",
      value: [entityIdOf(1), entityIdOf(2)],
    });
    mockGraph([entityIdOf(2)]);
    answerWith("Organisation", 0.95);

    expect(
      await run({
        entityProperties: "*",
        entities: [
          {
            __stored: true,
            kind: "EntityId",
            array: false,
            of: stored,
            index: 1,
          },
        ],
      }),
    ).toMatchObject({ code: StatusCode.Ok });

    const { input, question } = firstCall();
    expect(JSON.parse(input)).toEqual({
      entityTypes: ["Organization"],
      properties: { Name: "Company 02" },
    });
    expect(question.instructions).toContain("this entity");
  });

  it("classifies several entities together", async () => {
    mockGraph([entityIdOf(1), entityIdOf(2)]);
    answerWith("Organisation", 0.95);

    expect(
      await run({
        entities: [entityIdOf(1), entityIdOf(2)],
        entityProperties: "*",
      }),
    ).toMatchObject({ code: StatusCode.Ok });

    expect(JSON.parse(firstCall().input)).toHaveLength(2);
    expect(firstCall().question.instructions).toContain("taken together");
  });

  it("does not send entities without an explicit property selection", async () => {
    mockGraph([entityIdOf(1)]);
    answerWith("Other", 0.2);
    expect(await run({ entities: [entityIdOf(1)] })).toMatchObject({
      code: StatusCode.InvalidArgument,
    });
    expect(getDecision).not.toHaveBeenCalled();
  });

  it.each([
    { selection: "one", properties: { Email: "work@example.com" } },
    {
      selection: "list",
      properties: { Email: "work@example.com", Name: "Example" },
    },
    {
      selection: "all",
      properties: { Email: "private@example.com", Name: "Example" },
    },
  ])(
    "sends the selected properties ($selection), filtering before resolving duplicate titles",
    async ({ selection, properties }) => {
      const selected = "https://example.com/types/property-type/work-email/";
      const privateEmail =
        "https://example.com/types/property-type/personal-email/";
      const name = "https://example.com/types/property-type/name/";
      const company = "https://example.com/types/entity-type/company/";
      const entityId = entityIdOf(1);
      const emailType = {
        1: { kind: "propertyType", inner: { schema: { title: "Email" } } },
      };
      vi.mocked(queryEntitySubgraph).mockResolvedValueOnce({
        subgraph: {
          roots: [{ baseId: entityId }],
          edges: {},
          temporalAxes: {
            resolved: {
              variable: {
                interval: { end: { limit: "2026-01-01T00:00:00Z" } },
              },
            },
          },
          vertices: {
            [selected]: emailType,
            [privateEmail]: emailType,
            [name]: {
              1: { kind: "propertyType", inner: { schema: { title: "Name" } } },
            },
            [company]: {
              1: {
                kind: "entityType",
                inner: {
                  schema: {
                    title: "Company",
                    properties: {
                      [selected]: { $ref: `${selected}v/1` },
                      [privateEmail]: { $ref: `${privateEmail}v/1` },
                      [name]: { $ref: `${name}v/1` },
                    },
                  },
                },
              },
            },
            [entityId]: {
              edition: {
                kind: "entity",
                inner: {
                  metadata: {
                    entityTypeIds: [`${company}v/1`],
                    recordId: { entityId },
                  },
                  properties: {
                    [selected]: "work@example.com",
                    [privateEmail]: "private@example.com",
                    [name]: "Example",
                  },
                },
              },
            },
          },
        },
      } as unknown as Awaited<ReturnType<typeof queryEntitySubgraph>>);
      const actual = await vi.importActual<{
        getSimpleGraph: typeof getSimpleGraph;
      }>("@local/hash-backend-utils/simplified-graph");
      vi.mocked(getSimpleGraph).mockImplementationOnce(actual.getSimpleGraph);
      answerWith("Organisation", 0.9);
      await run({
        entities: [entityId],
        entityProperties:
          selection === "all"
            ? "*"
            : selection === "list"
              ? `${selected} ${name}`
              : selected,
      });
      expect(JSON.parse(firstCall().input)).toEqual({
        entityTypes: ["Company"],
        properties,
      });
    },
  );

  it("fails for more than 20 entities, before reading them or calling the model", async () => {
    const entities = Array.from({ length: 21 }, (_, index) =>
      entityIdOf(index + 1),
    );

    expect(await run({ entities })).toEqual({
      code: StatusCode.InvalidArgument,
      message:
        "At most 20 entities can be classified together, but 21 were given.",
      contents: [],
    });
    expect(queryEntitySubgraph).not.toHaveBeenCalled();
    expect(getDecision).not.toHaveBeenCalled();
  });

  it("classifies entities that fill the limit exactly, and fails for one more character, without calling the model", async () => {
    const entityIds = [entityIdOf(1), entityIdOf(2)];
    const fixedCharacters =
      "Which category do these entities belong in, taken together? Each is given as the titles of its types and its properties keyed by title."
        .length + "PersonSomeone's own addressOrganisationOther".length;
    const padding =
      maxClassifyCharacters -
      fixedCharacters -
      JSON.stringify([
        { entityTypes: ["Organization"], properties: { Name: "" } },
        { entityTypes: ["Organization"], properties: { Name: "Company 02" } },
      ]).length;
    const padFirst = (extra: number) => (entityId: EntityId) => ({
      Name:
        entityId === entityIdOf(1)
          ? "x".repeat(padding + extra)
          : `Company ${entityId.slice(-2)}`,
    });

    mockGraph(entityIds, padFirst(0));
    answerWith("Organisation", 0.9);

    expect(
      await run({ entities: entityIds, entityProperties: "*" }),
    ).toMatchObject({
      code: StatusCode.Ok,
    });
    expect(firstCall().input.length + fixedCharacters).toBe(
      maxClassifyCharacters,
    );

    vi.mocked(getDecision).mockReset();
    mockGraph(entityIds, padFirst(1));

    expect(
      await run({ entities: entityIds, entityProperties: "*" }),
    ).toMatchObject({
      code: StatusCode.InvalidArgument,
      message: expect.stringContaining(
        "at least 70,001 characters, but at most 70,000 fit",
      ) as string,
    });
    expect(getDecision).not.toHaveBeenCalled();
  });

  it("stops encoding entities at the first that goes over the limit", async () => {
    const entityIds = [entityIdOf(1), entityIdOf(2)];
    const encodeSecond = vi.fn(() => ({}));

    mockGraph(entityIds, (entityId) =>
      entityId === entityIdOf(1)
        ? { Name: "x".repeat(maxClassifyCharacters) }
        : { toJSON: encodeSecond },
    );

    expect(
      await run({ entities: entityIds, entityProperties: "*" }),
    ).toMatchObject({
      code: StatusCode.InvalidArgument,
    });
    expect(encodeSecond).not.toHaveBeenCalled();
    expect(getDecision).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: "both text and entities",
      text: "ada",
      entities: [entityIdOf(1)],
      message: "Give either text or entities to classify, not both.",
    },
    {
      name: "neither text nor entities, as when the value connected is missing",
      message: "There is nothing to classify: no text or entities were given.",
    },
  ])(
    "fails for $name, without calling the model",
    async ({ text, entities, message }) => {
      expect(await run({ text, entities })).toEqual({
        code: StatusCode.InvalidArgument,
        message,
        contents: [],
      });
      expect(getDecision).not.toHaveBeenCalled();
    },
  );

  it("fails for empty text, without calling the model", async () => {
    expect(await run({ text: " \n" })).toMatchObject({
      code: StatusCode.InvalidArgument,
      message: "The text to classify is empty.",
    });
    expect(getDecision).not.toHaveBeenCalled();
  });

  it("fails for categories whose names differ only in case, without calling the model", async () => {
    expect(
      await run({
        text: "ada@example.edu",
        categories: [{ name: "Person" }, { name: "person" }],
      }),
    ).toMatchObject({
      code: StatusCode.InvalidArgument,
      message:
        "Give each category a different name: categories 1 and 2 are the same.",
    });
    expect(getDecision).not.toHaveBeenCalled();
  });

  it("classifies text that fits in the limit, and fails for text that doesn't, without calling the model", async () => {
    const question = "Which category does this text belong in?";
    const fixedCharacters =
      question.length + "PersonSomeone's own addressOrganisationOther".length;

    answerWith("Other", 0.3);
    expect(
      await run({ text: "x".repeat(maxClassifyCharacters - fixedCharacters) }),
    ).toMatchObject({ code: StatusCode.Ok });

    vi.mocked(getDecision).mockReset();

    expect(
      await run({
        text: "x".repeat(maxClassifyCharacters - fixedCharacters + 1),
      }),
    ).toMatchObject({
      code: StatusCode.InvalidArgument,
      message: expect.stringContaining("at most 70,000 fit") as string,
    });
    expect(getDecision).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: "declines",
      answer: { status: "refusal" as const },
      message: "The model declined to classify this.",
    },
    {
      name: "fails in a way repeating won't fix",
      answer: { status: "error" as const, message: "Bad request" },
      message: "Bad request",
    },
  ])(
    "fails with no outputs when the model $name",
    async ({ answer, message }) => {
      vi.mocked(getDecision).mockResolvedValueOnce(answer);

      expect(await run({ text: "ada@example.edu" })).toEqual({
        code: StatusCode.Internal,
        message,
        contents: [],
      });
    },
  );
});
