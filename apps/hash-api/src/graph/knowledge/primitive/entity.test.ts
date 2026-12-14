import { Result } from "effect";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import {
  HashEntity,
  queryEntities,
  summarizeEntities,
} from "@local/hash-graph-sdk/entity";
import { Program, Value } from "@local/hashql";

import { runHashqlProgram } from "../../hashql-client";
import { canUserReadEntity, getLatestEntityById } from "./entity";

import type { ImpureGraphContext } from "../../context-types";
import type * as HashqlClient from "../../hashql-client";
import type {
  ActorEntityUuid,
  EntityId,
  UserId,
} from "@blockprotocol/type-system";
import type * as GraphSdkEntity from "@local/hash-graph-sdk/entity";

vi.mock("../../hashql-client", async (importOriginal) => {
  const original = await importOriginal<typeof HashqlClient>();
  return {
    ...original,
    runHashqlProgram: vi.fn(),
  };
});

vi.mock("@local/hash-graph-sdk/entity", async (importOriginal) => {
  const original = await importOriginal<typeof GraphSdkEntity>();
  return {
    ...original,
    queryEntities: vi.fn(),
    summarizeEntities: vi.fn(),
  };
});

const actorId = "11111111-1111-4111-8111-111111111111" as UserId;
const systemActorId = "99999999-9999-4999-8999-999999999999" as ActorEntityUuid;
const webUuid = "36fb3cd2-a500-493e-ab1e-e0b3a40839aa";
const entityUuidA = "17562306-35b5-4bb1-bda3-1c5ddea833ea";
const draftUuid = "22222222-35b5-4bb1-bda3-1c5ddea833ea";
const editionUuid = "b152948f-5bc2-43e6-a6ff-87d8006f0fae";
const timestampMs = BigInt(Date.UTC(2025, 0, 1, 0, 0, 0));

const liveEntityIdA = `${webUuid}~${entityUuidA}` as EntityId;
const draftEntityIdA = `${webUuid}~${entityUuidA}~${draftUuid}` as EntityId;

const opaque = <const Name extends string, T>(
  name: Name,
  value: T,
): Value.Opaque<Name, T> => new Value.Opaque<Name, T>(name, value);

const none = () => opaque("::core::option::None", null);
const some = <T>(value: T) => opaque("::core::option::Some", value);

const makeHashqlEntity = (
  entityUuid: string,
  draftId?: string,
): GraphSdkEntity.HashqlEntity => {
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
      __hack_is_draft: draftId !== undefined,
      archived: false,
      confidence: none(),
      entity_type_ids: new Value.List([
        opaque("::graph::types::ontology::VersionedUrl", {
          base_url: opaque(
            "::graph::types::ontology::BaseUrl",
            opaque(
              "::core::url::Url",
              "https://hash.ai/@h/types/entity-type/block/",
            ),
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
          created_by_id: makeActorUuid(actorId),
          deletion: none(),
          edition: opaque(
            "::graph::types::knowledge::entity::EntityEditionProvenance",
            {
              archived_by_id: none(),
              created_by_id: makeActorUuid(actorId),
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
                        "::graph::types::provenance::ApiOriginType",
                        { api: null },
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
          draft_id:
            draftId !== undefined
              ? some(
                  opaque(
                    "::graph::types::knowledge::entity::DraftId",
                    makeUuid(draftId),
                  ),
                )
              : none(),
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
    properties: {},
  });
};

const kratosSession: HashqlClient.KratosSessionCredentials = {
  actorId,
  headers: { "X-Session-Token": "session-token" },
};

const makeContext = (
  session?: HashqlClient.KratosSessionCredentials,
): ImpureGraphContext => ({
  graphApi: {} as ImpureGraphContext["graphApi"],
  ...(session !== undefined ? { kratosSession: session } : {}),
  provenance: {
    actorType: "user",
    origin: { type: "api" },
  },
});

const mockedRunHashqlProgram = vi.mocked(runHashqlProgram);
const mockedQueryEntities = vi.mocked(queryEntities);
const mockedSummarizeEntities = vi.mocked(summarizeEntities);

beforeEach(() => {
  mockedRunHashqlProgram.mockReset();
  mockedQueryEntities.mockReset();
  mockedSummarizeEntities.mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("getLatestEntityById", () => {
  test("signed-in live entity", async () => {
    const rawEntity = makeHashqlEntity(entityUuidA);
    mockedRunHashqlProgram.mockResolvedValue({
      value: new Value.List([rawEntity]),
      advisories: [],
    });

    const entity = await getLatestEntityById(
      makeContext(kratosSession),
      { actorId },
      { entityId: liveEntityIdA },
    );

    expect(entity.entityId).toBe(liveEntityIdA);
    expect(mockedQueryEntities).not.toHaveBeenCalled();
    expect(mockedRunHashqlProgram).toHaveBeenCalledTimes(1);

    const [, program, values] = mockedRunHashqlProgram.mock.calls[0]!;
    const compiled = Result.getOrThrow(Program.compile(program));
    expect(compiled).toContain("draft_id");
    expect(compiled).toContain("::kernel::special_form::if");
    expect(compiled).toContain("::`core`::`option`::`None`");
    expect(compiled).toContain("::`core`::`option`::`Some`");
    expect(values).toMatchObject({
      webId: webUuid,
      entityUuid: entityUuidA,
      draftId: "",
    });
  });

  test("signed-in draft entity", async () => {
    const rawEntity = makeHashqlEntity(entityUuidA, draftUuid);
    mockedRunHashqlProgram.mockResolvedValue({
      value: new Value.List([rawEntity]),
      advisories: [],
    });

    const entity = await getLatestEntityById(
      makeContext(kratosSession),
      { actorId },
      { entityId: draftEntityIdA },
    );

    expect(entity.entityId).toBe(draftEntityIdA);
    expect(mockedQueryEntities).not.toHaveBeenCalled();

    const [, program, values] = mockedRunHashqlProgram.mock.calls[0]!;
    const compiled = Result.getOrThrow(Program.compile(program));
    expect(compiled).toContain("draft_id");
    expect(compiled).toContain("::kernel::special_form::if");
    expect(values).toMatchObject({
      webId: webUuid,
      entityUuid: entityUuidA,
      draftId: draftUuid,
    });
  });

  test("signed-in missing entity", async () => {
    mockedRunHashqlProgram.mockResolvedValue({
      value: new Value.List([]),
      advisories: [],
    });

    await expect(
      getLatestEntityById(
        makeContext(kratosSession),
        { actorId },
        { entityId: liveEntityIdA },
      ),
    ).rejects.toThrow(
      `Entity with entityId ${liveEntityIdA} doesn't exist or cannot be accessed by requesting user.`,
    );
  });

  test("signed-in duplicate entities", async () => {
    const rawEntity = makeHashqlEntity(entityUuidA);
    const duplicate = makeHashqlEntity(entityUuidA, draftUuid);
    mockedRunHashqlProgram.mockResolvedValue({
      value: new Value.List([rawEntity, duplicate]),
      advisories: [],
    });

    await expect(
      getLatestEntityById(
        makeContext(kratosSession),
        { actorId },
        { entityId: liveEntityIdA },
      ),
    ).rejects.toThrow(
      `Latest entity with entityId ${liveEntityIdA} returned more than one result with ids: ${draftEntityIdA}`,
    );
  });

  test("machine actor fallback", async () => {
    const fallbackEntity = HashEntity.fromHashql(makeHashqlEntity(entityUuidA));
    mockedQueryEntities.mockResolvedValue({
      entities: [fallbackEntity],
    });

    const entity = await getLatestEntityById(
      makeContext(kratosSession),
      { actorId: systemActorId },
      { entityId: liveEntityIdA },
    );

    expect(entity).toBe(fallbackEntity);
    expect(mockedRunHashqlProgram).not.toHaveBeenCalled();
    expect(mockedQueryEntities).toHaveBeenCalledTimes(1);
  });

  test("invalid entity id rejection", async () => {
    await expect(
      getLatestEntityById(
        makeContext(kratosSession),
        { actorId },
        { entityId: `${webUuid}~${entityUuidA}~` as EntityId },
      ),
    ).rejects.toThrow("Invalid entityId");

    expect(mockedRunHashqlProgram).not.toHaveBeenCalled();
    expect(mockedQueryEntities).not.toHaveBeenCalled();
  });
});

describe("canUserReadEntity", () => {
  test("signed-in live entity", async () => {
    mockedRunHashqlProgram.mockResolvedValue({
      value: new Value.List([makeHashqlEntity(entityUuidA)]),
      advisories: [],
    });

    const readable = await canUserReadEntity(
      makeContext(kratosSession),
      { actorId },
      { entityId: liveEntityIdA, includeDrafts: false },
    );

    expect(readable).toBe(true);
    expect(mockedSummarizeEntities).not.toHaveBeenCalled();
    const [, program, values, options] = mockedRunHashqlProgram.mock.calls[0]!;
    expect(options).toEqual({ unsafePartialEntities: true });
    const compiled = Result.getOrThrow(Program.compile(program));
    expect(compiled).toContain("draft_id");
    expect(compiled).toContain("::core::option::None");
    expect(compiled).toContain("::`core`::`option`::`Some`");
    expect(compiled).toContain("::kernel::special_form::if");
    expect(values).toMatchObject({
      webId: webUuid,
      entityUuid: entityUuidA,
      draftId: "",
      includeDrafts: false,
    });
  });

  test("signed-in specific draft", async () => {
    mockedRunHashqlProgram.mockResolvedValue({
      value: new Value.List([makeHashqlEntity(entityUuidA, draftUuid)]),
      advisories: [],
    });

    const readable = await canUserReadEntity(
      makeContext(kratosSession),
      { actorId },
      { entityId: draftEntityIdA, includeDrafts: false },
    );

    expect(readable).toBe(true);
    const [, program, values] = mockedRunHashqlProgram.mock.calls[0]!;
    expect(Result.getOrThrow(Program.compile(program))).toContain("draft_id");
    expect(values).toMatchObject({
      webId: webUuid,
      entityUuid: entityUuidA,
      draftId: draftUuid,
      includeDrafts: false,
    });
  });

  test("signed-in includeDrafts live or draft", async () => {
    mockedRunHashqlProgram.mockResolvedValue({
      value: new Value.List([makeHashqlEntity(entityUuidA, draftUuid)]),
      advisories: [],
    });

    const readable = await canUserReadEntity(
      makeContext(kratosSession),
      { actorId },
      { entityId: liveEntityIdA, includeDrafts: true },
    );

    expect(readable).toBe(true);
    const [, program, values] = mockedRunHashqlProgram.mock.calls[0]!;
    const compiled = Result.getOrThrow(Program.compile(program));
    expect(compiled).toContain("draft_id");
    expect(values).toMatchObject({
      webId: webUuid,
      entityUuid: entityUuidA,
      draftId: "",
      includeDrafts: true,
    });
  });

  test("signed-in inaccessible entity", async () => {
    mockedRunHashqlProgram.mockResolvedValue({
      value: new Value.List([]),
      advisories: [],
    });

    await expect(
      canUserReadEntity(
        makeContext(kratosSession),
        { actorId },
        { entityId: liveEntityIdA, includeDrafts: false },
      ),
    ).rejects.toThrow(
      `Entity with entityId ${liveEntityIdA} doesn't exist or cannot be accessed by requesting user.`,
    );
  });

  test("machine actor summarizeEntities fallback", async () => {
    mockedSummarizeEntities.mockResolvedValue({ count: 1 });

    const readable = await canUserReadEntity(
      makeContext(kratosSession),
      { actorId: systemActorId },
      { entityId: liveEntityIdA, includeDrafts: false },
    );

    expect(readable).toBe(true);
    expect(mockedRunHashqlProgram).not.toHaveBeenCalled();
    expect(mockedSummarizeEntities).toHaveBeenCalledTimes(1);
  });

  test("invalid entity id rejection", async () => {
    await expect(
      canUserReadEntity(
        makeContext(kratosSession),
        { actorId },
        {
          entityId: `${webUuid}~${entityUuidA}~` as EntityId,
          includeDrafts: false,
        },
      ),
    ).rejects.toThrow("Invalid entityId");

    expect(mockedRunHashqlProgram).not.toHaveBeenCalled();
    expect(mockedSummarizeEntities).not.toHaveBeenCalled();
  });
});
