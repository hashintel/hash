import { Result } from "effect";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { publicUserAccountId } from "@local/hash-backend-utils/public-user-account-id";
import { HashEntity, queryEntities } from "@local/hash-graph-sdk/entity";
import { systemPropertyTypes } from "@local/hash-isomorphic-utils/ontology-type-ids";
import { Program, Value } from "@local/hashql";

import { runHashqlProgram } from "../graph/hashql-client";
import { getFileEntity } from "./index";

import type { ImpureGraphContext } from "../graph/context-types";
import type * as HashqlClient from "../graph/hashql-client";
import type { EntityId, UserId } from "@blockprotocol/type-system";
import type * as GraphSdkEntity from "@local/hash-graph-sdk/entity";

vi.mock("../graph/hashql-client", async (importOriginal) => {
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
  };
});

const actorId = "11111111-1111-4111-8111-111111111111" as UserId;
const webUuid = "36fb3cd2-a500-493e-ab1e-e0b3a40839aa";
const entityUuid = "17562306-35b5-4bb1-bda3-1c5ddea833ea";
const editionUuidOlder = "b152948f-5bc2-43e6-a6ff-87d8006f0fae";
const editionUuidNewer = "c152948f-5bc2-43e6-a6ff-87d8006f0faf";
const entityId = `${webUuid}~${entityUuid}` as EntityId;
const fileStorageKeyBaseUrl =
  systemPropertyTypes.fileStorageKey.propertyTypeBaseUrl;

const opaque = <const Name extends string, T>(
  name: Name,
  value: T,
): Value.Opaque<Name, T> => new Value.Opaque<Name, T>(name, value);

const none = () => opaque("::core::option::None", null);

const makeFileHashqlEdition = ({
  editionUuid,
  decisionTimeStartMs,
  storageKey,
  archived = false,
}: {
  editionUuid: string;
  decisionTimeStartMs: bigint;
  storageKey: string;
  archived?: boolean;
}): GraphSdkEntity.HashqlEntity => {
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
      archived,
      confidence: none(),
      entity_type_ids: new Value.List([
        opaque("::graph::types::ontology::VersionedUrl", {
          base_url: opaque(
            "::graph::types::ontology::BaseUrl",
            opaque(
              "::core::url::Url",
              "https://hash.ai/@h/types/entity-type/file/",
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
            makeTimestamp(decisionTimeStartMs),
          ),
          created_at_transaction_time: opaque(
            "::graph::temporal::TransactionTime",
            makeTimestamp(decisionTimeStartMs),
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
          draft_id: none(),
        }),
      }),
      temporal_versioning: opaque(
        "::graph::types::knowledge::entity::TemporalMetadata",
        {
          decision_time: opaque(
            "::graph::temporal::DecisionTime",
            makeInterval(decisionTimeStartMs),
          ),
          transaction_time: opaque(
            "::graph::temporal::TransactionTime",
            makeInterval(decisionTimeStartMs),
          ),
        },
      ),
    }),
    properties: {
      [fileStorageKeyBaseUrl]: storageKey,
    },
  });
};

const kratosSession: HashqlClient.KratosSessionCredentials = {
  actorId,
  headers: { cookie: "ory_kratos_session=token" },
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

beforeEach(() => {
  mockedRunHashqlProgram.mockReset();
  mockedQueryEntities.mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("getFileEntity", () => {
  test("signed-in live latest decisionTime edition", async () => {
    const targetKey = `${entityId}/1700000000000/report.pdf`;
    const olderEdition = makeFileHashqlEdition({
      editionUuid: editionUuidOlder,
      decisionTimeStartMs: BigInt(Date.UTC(2025, 0, 1, 0, 0, 0)),
      storageKey: targetKey,
    });
    const newerArchivedEdition = makeFileHashqlEdition({
      editionUuid: editionUuidNewer,
      decisionTimeStartMs: BigInt(Date.UTC(2025, 0, 2, 0, 0, 0)),
      storageKey: targetKey,
      archived: true,
    });
    const otherKeyEdition = makeFileHashqlEdition({
      editionUuid: "d152948f-5bc2-43e6-a6ff-87d8006f0fb0",
      decisionTimeStartMs: BigInt(Date.UTC(2025, 0, 3, 0, 0, 0)),
      storageKey: `${entityId}/1700000000001/other.pdf`,
    });

    mockedRunHashqlProgram.mockResolvedValue({
      value: new Value.List([
        olderEdition,
        otherKeyEdition,
        newerArchivedEdition,
      ]),
      advisories: [],
    });

    const fileEntity = await getFileEntity(
      makeContext(kratosSession),
      { actorId },
      { entityId, key: targetKey },
    );

    expect(fileEntity?.metadata.recordId.editionId).toBe(editionUuidNewer);
    expect(mockedQueryEntities).not.toHaveBeenCalled();

    const [, program, values] = mockedRunHashqlProgram.mock.calls[0]!;
    const compiled = Result.getOrThrow(Program.compile(program));
    expect(compiled).toContain("UnboundedTemporalBound");
    expect(compiled).toContain("draft_id");
    expect(compiled).toContain("::core::option::None");
    expect(compiled).toContain("::kernel::special_form::if");
    expect(compiled).not.toContain("archived");
    expect(values).toMatchObject({
      webId: webUuid,
      entityUuid,
      includeDrafts: false,
    });
  });

  test("signed-in includeDrafts edition", async () => {
    const targetKey = `${entityId}/1700000000000/draft.pdf`;
    mockedRunHashqlProgram.mockResolvedValue({
      value: new Value.List([
        makeFileHashqlEdition({
          editionUuid: editionUuidOlder,
          decisionTimeStartMs: BigInt(Date.UTC(2025, 0, 1, 0, 0, 0)),
          storageKey: targetKey,
        }),
      ]),
      advisories: [],
    });

    const fileEntity = await getFileEntity(
      makeContext(kratosSession),
      { actorId },
      { entityId, key: targetKey, includeDrafts: true },
    );

    expect(fileEntity?.metadata.recordId.editionId).toBe(editionUuidOlder);
    const [, program, values] = mockedRunHashqlProgram.mock.calls[0]!;
    const compiled = Result.getOrThrow(Program.compile(program));
    expect(compiled).toContain("UnboundedTemporalBound");
    expect(compiled).toContain("draft_id");
    expect(compiled).not.toContain("archived");
    expect(values).toMatchObject({
      webId: webUuid,
      entityUuid,
      includeDrafts: true,
    });
  });

  test("signed-in non-matching storage key", async () => {
    mockedRunHashqlProgram.mockResolvedValue({
      value: new Value.List([
        makeFileHashqlEdition({
          editionUuid: editionUuidOlder,
          decisionTimeStartMs: BigInt(Date.UTC(2025, 0, 1, 0, 0, 0)),
          storageKey: `${entityId}/1700000000000/other.pdf`,
        }),
      ]),
      advisories: [],
    });

    const fileEntity = await getFileEntity(
      makeContext(kratosSession),
      { actorId },
      { entityId, key: `${entityId}/1700000000000/missing.pdf` },
    );

    expect(fileEntity).toBeUndefined();
  });

  test("public user queryEntities fallback", async () => {
    const targetKey = `${entityId}/1700000000000/public.pdf`;
    const fallbackEntity = HashEntity.fromHashql(
      makeFileHashqlEdition({
        editionUuid: editionUuidOlder,
        decisionTimeStartMs: BigInt(Date.UTC(2025, 0, 1, 0, 0, 0)),
        storageKey: targetKey,
      }),
    );
    mockedQueryEntities.mockResolvedValue({
      entities: [fallbackEntity],
    });

    const fileEntity = await getFileEntity(
      makeContext(),
      { actorId: publicUserAccountId },
      { entityId, key: targetKey },
    );

    expect(fileEntity).toBe(fallbackEntity);
    expect(mockedRunHashqlProgram).not.toHaveBeenCalled();
    expect(mockedQueryEntities).toHaveBeenCalledTimes(1);
  });
});
