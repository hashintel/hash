import { Result } from "effect";
import { afterEach, describe, expect, expectTypeOf, test, vi } from "vitest";

import { HashEntity } from "@local/hash-graph-sdk/entity";
import { apiOrigin } from "@local/hash-isomorphic-utils/environment";
import { Client, ClientError, Program, Value } from "@local/hashql";
import * as Draft from "@local/hashql/Draft";

import { mapHashqlEntities, runFrontendHashql } from "./hashql-client";

import type {
  BaseUrl,
  EntityId,
  PropertyObjectWithMetadata,
  TypeIdsAndPropertiesForEntity,
} from "@blockprotocol/type-system";
import type { HashqlEntity } from "@local/hash-graph-sdk/entity";
import type { Type } from "@local/hashql";

const webUuid = "36fb3cd2-a500-493e-ab1e-e0b3a40839aa";
const entityUuidA = "17562306-35b5-4bb1-bda3-1c5ddea833ea";
const entityUuidB = "27562306-35b5-4bb1-bda3-1c5ddea833eb";
const editionUuid = "b152948f-5bc2-43e6-a6ff-87d8006f0fae";
const actorUuid = "4ed14962-7132-4453-8fc5-39b5c2131d45";
const timestampMs = BigInt(Date.UTC(2025, 0, 1, 0, 0, 0));

const entityIdA = `${webUuid}~${entityUuidA}` as EntityId;

const titleBaseUrl = "https://example.com/property-type/title/" as BaseUrl;

const opaque = <const Name extends string, T>(
  name: Name,
  value: T,
): Value.Opaque<Name, T> => new Value.Opaque<Name, T>(name, value);

const none = () => opaque("::core::option::None", null);

const makeHashqlEntity = (entityUuid: string, title: string): HashqlEntity => {
  const makeUuid = (uuid: string) => opaque("::core::uuid::Uuid", uuid);
  const makeEntityUuid = (uuid: string) =>
    opaque("::graph::types::knowledge::entity::EntityUuid", makeUuid(uuid));
  const makeActorUuid = (uuid: string) =>
    opaque(
      "::graph::types::principal::actor::ActorEntityUuid",
      makeEntityUuid(uuid),
    );
  const makeTimestamp = (ms: bigint) =>
    opaque("::graph::temporal::Timestamp", ms);
  const makeInterval = (startMs: bigint) =>
    opaque("::graph::temporal::Interval", {
      start: opaque(
        "::graph::temporal::InclusiveTemporalBound",
        makeTimestamp(startMs),
      ),
      end: opaque("::graph::temporal::UnboundedTemporalBound", null),
    });

  return opaque("::graph::types::knowledge::entity::Entity", {
    encodings: opaque("::graph::types::knowledge::entity::EntityEncodings", {
      vectors: null,
    }),
    link_data: none(),
    metadata: opaque("::graph::types::knowledge::entity::EntityMetadata", {
      __hack_is_draft: false,
      archived: false,
      confidence: none(),
      entity_type_ids: new Value.List([
        opaque("::graph::types::ontology::VersionedUrl", {
          base_url: opaque(
            "::graph::types::ontology::BaseUrl",
            opaque("::core::url::Url", "https://example.com/entity-type/item/"),
          ),
          version: opaque("::graph::ontology::OntologyTypeVersion", "1"),
        }),
      ]),
      properties: opaque(
        "::graph::types::knowledge::entity::PropertyObjectMetadata",
        new Value.Dict([["value", {}]]),
      ),
      provenance: opaque(
        "::graph::types::knowledge::entity::EntityProvenance",
        {
          created_at_decision_time: opaque(
            "::graph::temporal::DecisionTime",
            makeTimestamp(timestampMs),
          ),
          created_at_transaction_time: opaque(
            "::graph::temporal::TransactionTime",
            makeTimestamp(timestampMs),
          ),
          created_by_id: makeActorUuid(actorUuid),
          deletion: none(),
          edition: opaque(
            "::graph::types::knowledge::entity::EntityEditionProvenance",
            {
              archived_by_id: none(),
              created_by_id: makeActorUuid(actorUuid),
              created_from_draft_id: none(),
              provided: opaque(
                "::graph::types::knowledge::entity::ProvidedEntityEditionProvenance",
                {
                  actor_type: opaque(
                    "::graph::types::principal::actor::UserActorType",
                    { user: null },
                  ),
                  origin: opaque(
                    "::graph::types::provenance::OriginProvenance",
                    {
                      api_key_public_id: none(),
                      device_id: none(),
                      environment: none(),
                      id: none(),
                      semantic_version: none(),
                      session_id: none(),
                      type: opaque(
                        "::graph::types::provenance::WebAppOriginType",
                        { web_app: null },
                      ),
                      user_agent: none(),
                      version: none(),
                    },
                  ),
                  sources: new Value.List([]),
                },
              ),
            },
          ),
          first_non_draft_created_at_decision_time: none(),
          first_non_draft_created_at_transaction_time: none(),
        },
      ),
      read_only: false,
      record_id: opaque("::graph::types::knowledge::entity::RecordId", {
        edition_id: opaque(
          "::graph::types::knowledge::entity::EntityEditionId",
          makeUuid(editionUuid),
        ),
        entity_id: opaque("::graph::types::knowledge::entity::EntityId", {
          web_id: opaque(
            "::graph::types::principal::actor_group::web::WebId",
            opaque(
              "::graph::types::principal::actor_group::ActorGroupEntityUuid",
              makeUuid(webUuid),
            ),
          ),
          entity_uuid: makeEntityUuid(entityUuid),
          draft_id: none(),
        }),
      }),
      temporal_versioning: opaque(
        "::graph::types::knowledge::entity::TemporalMetadata",
        {
          decision_time: opaque(
            "::graph::temporal::DecisionTime",
            makeInterval(timestampMs),
          ),
          transaction_time: opaque(
            "::graph::temporal::TransactionTime",
            makeInterval(timestampMs),
          ),
        },
      ),
    }),
    properties: {
      [titleBaseUrl]: title,
    },
  });
};

const echoProgram = Draft.program(
  { label: String },
  (_, { label }) => label,
).pipe(Result.getOrThrow, Program.program);

const entitiesProgram = Program.program(
  Program.Expression.fromJExpr<
    Type.List<Program.Query.Entity>,
    Program.Inputs.Empty
  >("entities"),
);

const stringResponse = (value: string) =>
  new Response(
    JSON.stringify({
      value: { String: value },
      advisories: [],
    }),
    {
      status: 200,
      headers: { "content-type": "application/json" },
    },
  );

describe("runFrontendHashql", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("proxy url and default request options", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(stringResponse("hello"));

    const output = await runFrontendHashql(echoProgram, { label: "hello" });

    expectTypeOf(output.value).toEqualTypeOf<string>();
    expect(output.value).toBe("hello");
    expect(output.advisories).toEqual([]);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const [input, init] = fetchSpy.mock.calls[0] ?? [];
    const requestUrl =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input?.url;
    expect(requestUrl).toBe(`${apiOrigin}/_api/hashql`);
    expect(init?.credentials).toBe("include");
    expect(init?.redirect).toBe("error");
    expect(new Headers(init?.headers).get("cookie")).toBeNull();

    const rejectInvalidInput = () =>
      runFrontendHashql(echoProgram, {
        // @ts-expect-error label expects a string input
        label: 42,
      });
    expect(rejectInvalidInput).toBeTypeOf("function");
  });

  test("ssr cookie header forwarding", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(stringResponse("ssr"));

    await runFrontendHashql(
      echoProgram,
      { label: "ssr" },
      { cookie: "ory_kratos_session=session-cookie" },
    );

    const [, init] = fetchSpy.mock.calls[0] ?? [];
    expect(new Headers(init?.headers).get("cookie")).toBe(
      "ory_kratos_session=session-cookie",
    );
  });

  test("empty cookie header omission", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(stringResponse("empty-cookie"));

    await runFrontendHashql(
      echoProgram,
      { label: "empty-cookie" },
      { cookie: "" },
    );

    const [, init] = fetchSpy.mock.calls[0] ?? [];
    expect(new Headers(init?.headers).get("cookie")).toBeNull();
  });

  test("pre-aborted signal", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const controller = new AbortController();
    const abortReason = new Error("already-aborted");
    controller.abort(abortReason);

    await expect(
      runFrontendHashql(
        echoProgram,
        { label: "never" },
        { signal: controller.signal },
      ),
    ).rejects.toBe(abortReason);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test("mid-flight abort", async () => {
    const controller = new AbortController();
    const abortReason = new Error("cancelled-in-flight");

    vi.spyOn(globalThis, "fetch").mockImplementation(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(
              init.signal?.reason instanceof Error
                ? init.signal.reason
                : new Error("aborted"),
            );
          });
        }),
    );

    const pending = runFrontendHashql(
      echoProgram,
      { label: "slow" },
      { signal: controller.signal },
    );
    controller.abort(abortReason);

    await expect(pending).rejects.toBe(abortReason);
  });

  test("client error propagation", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          type: "about:blank",
          title: "Unauthorized",
          status: 401,
        }),
        {
          status: 401,
          headers: { "content-type": "application/problem+json" },
        },
      ),
    );

    const error = await runFrontendHashql(echoProgram, {
      label: "unauthorized",
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ClientError.ClientError);
    if (error instanceof ClientError.ClientError) {
      expect(error.reason._tag).toBe("Rejected");
      if (error.reason._tag === "Rejected") {
        expect(error.reason.status).toBe(401);
      }
    }
  });

  test("unsafe partial entities option", async () => {
    const runPromiseSpy = vi.spyOn(Client, "runPromise").mockResolvedValue({
      value: new Value.List([]),
      advisories: [],
    });

    const partial = await runFrontendHashql(
      entitiesProgram,
      {},
      { unsafePartialEntities: true },
    );
    const whole = await runFrontendHashql(entitiesProgram, {});

    expect(runPromiseSpy.mock.calls.map(([, , options]) => options)).toEqual([
      expect.objectContaining({ unsafePartialEntities: true }),
      expect.not.objectContaining({ unsafePartialEntities: true }),
    ]);
    expectTypeOf(partial).toEqualTypeOf<
      Client.Output.PartialEntities<
        Program.Program.Type<typeof entitiesProgram>
      >
    >();
    expectTypeOf(whole).toEqualTypeOf<
      Client.Output.Of<typeof entitiesProgram>
    >();
    expectTypeOf(whole).not.toEqualTypeOf<typeof partial>();
  });
});

describe("mapHashqlEntities", () => {
  test("hash entity conversion and property map typing", () => {
    type ItemEntityTypeId = "https://example.com/entity-type/item/v/1";
    type ItemProperties = {
      [titleBaseUrl]: string;
    };
    type ItemPropertyMap = {
      entityTypeIds: [ItemEntityTypeId];
      properties: ItemProperties;
      propertiesWithMetadata: PropertyObjectWithMetadata;
    };

    const rawList = new Value.List([
      makeHashqlEntity(entityUuidA, "First"),
      makeHashqlEntity(entityUuidB, "Second"),
    ]);

    const defaultEntities = mapHashqlEntities(rawList);
    expectTypeOf(defaultEntities).toEqualTypeOf<
      HashEntity<TypeIdsAndPropertiesForEntity>[]
    >();
    expect(defaultEntities).toHaveLength(2);
    expect(defaultEntities[0]).toBeInstanceOf(HashEntity);
    expect(defaultEntities[0]?.entityId).toBe(entityIdA);

    const typedEntities = mapHashqlEntities<ItemPropertyMap>(rawList);
    expectTypeOf(typedEntities).toEqualTypeOf<HashEntity<ItemPropertyMap>[]>();
    expect(typedEntities[1]?.properties[titleBaseUrl]).toBe("Second");
  });
});
