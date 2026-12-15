import { describe, expect, expectTypeOf, test } from "vitest";

import { Value } from "@local/hashql";

import { HashEntity, HashLinkEntity } from "../src/entity.js";

import type { HashqlEntity } from "../src/entity.js";
import type {
  BaseUrl,
  PropertyObjectWithMetadata,
  TypeIdsAndPropertiesForEntity,
} from "@blockprotocol/type-system";

const baseUrlA = "https://example.com/property-type/a/" as BaseUrl;
const baseUrlAa = "https://example.com/property-type/aa/" as BaseUrl;
const baseUrlAaa = "https://example.com/property-type/aaa/" as BaseUrl;
const baseUrlB = "https://example.com/property-type/b/" as BaseUrl;
const baseUrlC = "https://example.com/property-type/c/" as BaseUrl;

const webUuid = "36fb3cd2-a500-493e-ab1e-e0b3a40839aa";
const entityUuid = "17562306-35b5-4bb1-bda3-1c5ddea833ea";
const draftUuid = "22222222-35b5-4bb1-bda3-1c5ddea833ea";
const editionUuid = "b152948f-5bc2-43e6-a6ff-87d8006f0fae";
const actorUuid = "4ed14962-7132-4453-8fc5-39b5c2131d45";
const archiverUuid = "5ed14962-7132-4453-8fc5-39b5c2131d45";
const deleterUuid = "6ed14962-7132-4453-8fc5-39b5c2131d45";
const leftEntityUuid = "7ed14962-7132-4453-8fc5-39b5c2131d45";
const rightEntityUuid = "8ed14962-7132-4453-8fc5-39b5c2131d45";
const sourceEntityUuid = "9ed14962-7132-4453-8fc5-39b5c2131d45";
const t0 = BigInt(Date.UTC(2025, 0, 1, 0, 0, 0));
const t1 = BigInt(Date.UTC(2025, 0, 2, 12, 30, 45, 500));
const t2 = BigInt(Date.UTC(2025, 0, 3, 0, 0, 0));

const opaque = <const Name extends string, T>(
  name: Name,
  value: T,
): Value.Opaque<Name, T> => new Value.Opaque<Name, T>(name, value);

const dict = (
  entries: readonly (readonly [string, Value.Value.Any])[],
): Value.Dict<string, Value.Value.Any> => new Value.Dict(entries);

const list = (
  members: readonly Value.Value.Any[],
): Value.List<Value.Value.Any> => new Value.List(members);

const none = () => opaque("::core::option::None", null);
const some = <T>(value: T) => opaque("::core::option::Some", value);

const makeUuid = (uuid: string) => opaque("::core::uuid::Uuid", uuid);
const makeEntityUuid = (uuid: string) =>
  opaque("::graph::types::knowledge::entity::EntityUuid", makeUuid(uuid));
const makeActorEntityUuid = (uuid: string) =>
  opaque(
    "::graph::types::principal::actor::ActorEntityUuid",
    makeEntityUuid(uuid),
  );
const makeWebId = (uuid: string) =>
  opaque(
    "::graph::types::principal::actor_group::web::WebId",
    opaque(
      "::graph::types::principal::actor_group::ActorGroupEntityUuid",
      makeUuid(uuid),
    ),
  );
const makeDraftId = (uuid: string) =>
  opaque("::graph::types::knowledge::entity::DraftId", makeUuid(uuid));
const makeEntityId = (webId: string, uuid: string, draftId?: string) =>
  opaque("::graph::types::knowledge::entity::EntityId", {
    web_id: makeWebId(webId),
    entity_uuid: makeEntityUuid(uuid),
    draft_id: draftId !== undefined ? some(makeDraftId(draftId)) : none(),
  });
const makeTimestamp = (ms: bigint) =>
  opaque("::graph::temporal::Timestamp", ms);
const makeDecisionTime = <T>(value: T) =>
  opaque("::graph::temporal::DecisionTime", value);
const makeTransactionTime = <T>(value: T) =>
  opaque("::graph::temporal::TransactionTime", value);
const makeInterval = (startMs: bigint, endMs?: bigint) =>
  opaque("::graph::temporal::Interval", {
    start: opaque(
      "::graph::temporal::InclusiveTemporalBound",
      makeTimestamp(startMs),
    ),
    end:
      endMs !== undefined
        ? opaque(
            "::graph::temporal::ExclusiveTemporalBound",
            makeTimestamp(endMs),
          )
        : opaque("::graph::temporal::UnboundedTemporalBound", null),
  });
const makeVersionedUrl = (baseUrl: string, version: string) =>
  opaque("::graph::types::ontology::VersionedUrl", {
    base_url: opaque(
      "::graph::types::ontology::BaseUrl",
      opaque("::core::url::Url", baseUrl),
    ),
    version: opaque("::graph::ontology::OntologyTypeVersion", version),
  });
const makeConfidence = (confidence: number | bigint) =>
  opaque("::graph::types::knowledge::entity::Confidence", confidence);

const createMinimalHashqlEntity = (): HashqlEntity =>
  opaque("::graph::types::knowledge::entity::Entity", {
    encodings: opaque("::graph::types::knowledge::entity::EntityEncodings", {
      vectors: null,
    }),
    link_data: none(),
    metadata: opaque("::graph::types::knowledge::entity::EntityMetadata", {
      archived: false,
      confidence: none(),
      entity_type_ids: new Value.List([
        makeVersionedUrl("https://hash.ai/@h/types/entity-type/person/", "1"),
      ]),
      properties: opaque(
        "::graph::types::knowledge::entity::PropertyObjectMetadata",
        dict([["value", {}]]),
      ),
      provenance: opaque(
        "::graph::types::knowledge::entity::EntityProvenance",
        {
          created_at_decision_time: makeDecisionTime(makeTimestamp(t0)),
          created_at_transaction_time: makeTransactionTime(makeTimestamp(t0)),
          created_by_id: makeActorEntityUuid(actorUuid),
          deletion: none(),
          edition: opaque(
            "::graph::types::knowledge::entity::EntityEditionProvenance",
            {
              archived_by_id: none(),
              created_by_id: makeActorEntityUuid(actorUuid),
              created_from_draft_id: none(),
              provided: opaque(
                "::graph::types::knowledge::entity::ProvidedEntityEditionProvenance",
                {
                  actor_type: opaque(
                    "::graph::types::principal::actor::MachineActorType",
                    { machine: null },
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
        entity_id: makeEntityId(webUuid, entityUuid),
      }),
      temporal_versioning: opaque(
        "::graph::types::knowledge::entity::TemporalMetadata",
        {
          decision_time: makeDecisionTime(makeInterval(t0)),
          transaction_time: makeTransactionTime(makeInterval(t0)),
        },
      ),
    }),
    properties: {},
  });

describe("HashEntity.fromHashql", () => {
  test("converts a minimal HashQL entity and omits absent optional fields", () => {
    const hashEntity = HashEntity.fromHashql(createMinimalHashqlEntity());

    expect(hashEntity.entityId).toBe(`${webUuid}~${entityUuid}`);
    expect(hashEntity.linkData).toBeUndefined();
    expect(hashEntity.properties).toEqual({});
    expect(hashEntity.propertiesMetadata).toEqual({ value: {} });
    expect(hashEntity.metadata).toEqual({
      recordId: {
        entityId: `${webUuid}~${entityUuid}`,
        editionId: editionUuid,
      },
      temporalVersioning: {
        decisionTime: {
          start: { kind: "inclusive", limit: "2025-01-01T00:00:00.000Z" },
          end: { kind: "unbounded" },
        },
        transactionTime: {
          start: { kind: "inclusive", limit: "2025-01-01T00:00:00.000Z" },
          end: { kind: "unbounded" },
        },
      },
      entityTypeIds: ["https://hash.ai/@h/types/entity-type/person/v/1"],
      archived: false,
      readOnly: false,
      provenance: {
        createdById: actorUuid,
        createdAtTransactionTime: "2025-01-01T00:00:00.000Z",
        createdAtDecisionTime: "2025-01-01T00:00:00.000Z",
        edition: {
          createdById: actorUuid,
          actorType: "machine",
          origin: { type: "api" },
        },
      },
    });
    expect("confidence" in hashEntity.metadata).toBe(false);
    expect("properties" in hashEntity.metadata).toBe(false);
    expect("sources" in hashEntity.metadata.provenance.edition).toBe(false);
    expect("deletedById" in hashEntity.metadata.provenance).toBe(false);
    expect("linkData" in hashEntity.toJSON()).toBe(false);
  });

  test("converts a fully populated HashQL link entity including properties, property metadata, provenance, and deletion", () => {
    const sourceProvenance = opaque(
      "::graph::types::provenance::SourceProvenance",
      {
        authors: new Value.List(["Alice", "Bob"]),
        entity_id: some(makeEntityId(webUuid, sourceEntityUuid)),
        first_published: some(makeTimestamp(t0)),
        last_updated: some(makeTimestamp(t1)),
        loaded_at: some(makeTimestamp(t2)),
        location: some(
          opaque("::graph::types::provenance::Location", {
            description: some("Reference page"),
            name: some("Example"),
            uri: some(opaque("::core::url::Url", "https://example.com/page")),
          }),
        ),
        type: opaque("::graph::types::provenance::WebpageSourceType", {
          webpage: null,
        }),
      },
    );

    const hashqlEntity: HashqlEntity = opaque(
      "::graph::types::knowledge::entity::Entity",
      {
        encodings: opaque(
          "::graph::types::knowledge::entity::EntityEncodings",
          {
            vectors: null,
          },
        ),
        link_data: some(
          opaque("::graph::types::knowledge::entity::LinkData", {
            left_entity_confidence: some(makeConfidence(1n)),
            left_entity_id: makeEntityId(webUuid, leftEntityUuid),
            left_entity_provenance: opaque(
              "::graph::types::knowledge::entity::PropertyProvenance",
              { sources: new Value.List([sourceProvenance]) },
            ),
            right_entity_confidence: some(makeConfidence(0.75)),
            right_entity_id: makeEntityId(webUuid, rightEntityUuid),
            right_entity_provenance: opaque(
              "::graph::types::knowledge::entity::PropertyProvenance",
              { sources: new Value.List([]) },
            ),
          }),
        ),
        metadata: opaque("::graph::types::knowledge::entity::EntityMetadata", {
          archived: true,
          confidence: some(makeConfidence(1n)),
          entity_type_ids: new Value.List([
            makeVersionedUrl(
              "https://hash.ai/@h/types/entity-type/person/",
              "1",
            ),
            makeVersionedUrl(
              "https://hash.ai/@h/types/entity-type/link/",
              "2-draft.lane.3",
            ),
          ]),
          properties: opaque(
            "::graph::types::knowledge::entity::PropertyObjectMetadata",
            dict([
              [
                "value",
                {
                  [baseUrlA]: dict([
                    [
                      "metadata",
                      dict([
                        ["confidence", 1n],
                        [
                          "dataTypeId",
                          "https://blockprotocol.org/@blockprotocol/types/data-type/number/v/1",
                        ],
                      ]),
                    ],
                  ]),
                  [baseUrlB]: dict([
                    [
                      "value",
                      list([
                        dict([
                          [
                            "metadata",
                            dict([
                              ["confidence", 0.5],
                              [
                                "dataTypeId",
                                "https://blockprotocol.org/@blockprotocol/types/data-type/text/v/1",
                              ],
                            ]),
                          ],
                        ]),
                      ]),
                    ],
                  ]),
                },
              ],
              ["metadata", dict([["confidence", 0.9]])],
            ]),
          ),
          provenance: opaque(
            "::graph::types::knowledge::entity::EntityProvenance",
            {
              created_at_decision_time: makeDecisionTime(makeTimestamp(t0)),
              created_at_transaction_time: makeTransactionTime(
                makeTimestamp(t0),
              ),
              created_by_id: makeActorEntityUuid(actorUuid),
              deletion: some(
                opaque(
                  "::graph::types::knowledge::entity::EntityDeletionProvenance",
                  {
                    deleted_at_decision_time: makeDecisionTime(
                      makeTimestamp(t2),
                    ),
                    deleted_at_transaction_time: makeTransactionTime(
                      makeTimestamp(t2),
                    ),
                    deleted_by_id: makeActorEntityUuid(deleterUuid),
                  },
                ),
              ),
              edition: opaque(
                "::graph::types::knowledge::entity::EntityEditionProvenance",
                {
                  archived_by_id: some(makeActorEntityUuid(archiverUuid)),
                  created_by_id: makeActorEntityUuid(actorUuid),
                  created_from_draft_id: some(makeDraftId(draftUuid)),
                  provided: opaque(
                    "::graph::types::knowledge::entity::ProvidedEntityEditionProvenance",
                    {
                      actor_type: opaque(
                        "::graph::types::principal::actor::AiActorType",
                        { ai: null },
                      ),
                      origin: opaque(
                        "::graph::types::provenance::OriginProvenance",
                        {
                          api_key_public_id: some("key_123"),
                          device_id: some("dev_1"),
                          environment: some("production"),
                          id: some("run_1"),
                          semantic_version: some(
                            opaque(
                              "::graph::types::provenance::SemanticVersion",
                              "1.2.3",
                            ),
                          ),
                          session_id: some("sess_1"),
                          type: opaque(
                            "::graph::types::provenance::FlowOriginType",
                            { step_ids: new Value.List(["step-1", "step-2"]) },
                          ),
                          user_agent: some(
                            opaque(
                              "::graph::types::provenance::UserAgent",
                              "hash-agent/1.0",
                            ),
                          ),
                          version: some("v1"),
                        },
                      ),
                      sources: new Value.List([sourceProvenance]),
                    },
                  ),
                },
              ),
              first_non_draft_created_at_decision_time: some(
                makeDecisionTime(makeTimestamp(t1)),
              ),
              first_non_draft_created_at_transaction_time: some(
                makeTransactionTime(makeTimestamp(t1)),
              ),
            },
          ),
          read_only: true,
          record_id: opaque("::graph::types::knowledge::entity::RecordId", {
            edition_id: opaque(
              "::graph::types::knowledge::entity::EntityEditionId",
              makeUuid(editionUuid),
            ),
            entity_id: makeEntityId(webUuid, entityUuid, draftUuid),
          }),
          temporal_versioning: opaque(
            "::graph::types::knowledge::entity::TemporalMetadata",
            {
              decision_time: makeDecisionTime(makeInterval(t0, t1)),
              transaction_time: makeTransactionTime(makeInterval(t0, t2)),
            },
          ),
        }),
        properties: {
          [baseUrlA]: 42n,
          [baseUrlB]: list(["hello", 3.5, true, null]),
          [baseUrlC]: dict([
            ["nonUrlKey", 7n],
            ["nested", list([dict([["ok", false]])])],
          ]),
          [baseUrlAa]: { [baseUrlAaa]: "nested-base-url-value" },
        },
      },
    );

    const hashEntity = HashEntity.fromHashql(hashqlEntity);
    const expectedSource = {
      type: "webpage",
      entityId: `${webUuid}~${sourceEntityUuid}`,
      authors: ["Alice", "Bob"],
      location: {
        name: "Example",
        uri: "https://example.com/page",
        description: "Reference page",
      },
      firstPublished: "2025-01-01T00:00:00.000Z",
      lastUpdated: "2025-01-02T12:30:45.500Z",
      loadedAt: "2025-01-03T00:00:00.000Z",
    };

    expect(hashEntity.entityId).toBe(`${webUuid}~${entityUuid}~${draftUuid}`);
    expect(hashEntity.properties).toEqual({
      [baseUrlA]: 42,
      [baseUrlB]: ["hello", 3.5, true, null],
      [baseUrlC]: { nonUrlKey: 7, nested: [{ ok: false }] },
      [baseUrlAa]: { [baseUrlAaa]: "nested-base-url-value" },
    });
    expect(hashEntity.metadata).toEqual({
      recordId: {
        entityId: `${webUuid}~${entityUuid}~${draftUuid}`,
        editionId: editionUuid,
      },
      temporalVersioning: {
        decisionTime: {
          start: { kind: "inclusive", limit: "2025-01-01T00:00:00.000Z" },
          end: { kind: "exclusive", limit: "2025-01-02T12:30:45.500Z" },
        },
        transactionTime: {
          start: { kind: "inclusive", limit: "2025-01-01T00:00:00.000Z" },
          end: { kind: "exclusive", limit: "2025-01-03T00:00:00.000Z" },
        },
      },
      entityTypeIds: [
        "https://hash.ai/@h/types/entity-type/person/v/1",
        "https://hash.ai/@h/types/entity-type/link/v/2-draft.lane.3",
      ],
      archived: true,
      readOnly: true,
      confidence: 1,
      properties: {
        value: {
          [baseUrlA]: {
            metadata: {
              confidence: 1,
              dataTypeId:
                "https://blockprotocol.org/@blockprotocol/types/data-type/number/v/1",
            },
          },
          [baseUrlB]: {
            value: [
              {
                metadata: {
                  confidence: 0.5,
                  dataTypeId:
                    "https://blockprotocol.org/@blockprotocol/types/data-type/text/v/1",
                },
              },
            ],
          },
        },
        metadata: { confidence: 0.9 },
      },
      provenance: {
        createdById: actorUuid,
        createdAtTransactionTime: "2025-01-01T00:00:00.000Z",
        createdAtDecisionTime: "2025-01-01T00:00:00.000Z",
        firstNonDraftCreatedAtTransactionTime: "2025-01-02T12:30:45.500Z",
        firstNonDraftCreatedAtDecisionTime: "2025-01-02T12:30:45.500Z",
        deletedById: deleterUuid,
        deletedAtTransactionTime: "2025-01-03T00:00:00.000Z",
        deletedAtDecisionTime: "2025-01-03T00:00:00.000Z",
        edition: {
          createdById: actorUuid,
          archivedById: archiverUuid,
          createdFromDraftId: draftUuid,
          actorType: "ai",
          origin: {
            type: "flow",
            stepIds: ["step-1", "step-2"],
            id: "run_1",
            version: "v1",
            semanticVersion: "1.2.3",
            environment: "production",
            deviceId: "dev_1",
            sessionId: "sess_1",
            apiKeyPublicId: "key_123",
            userAgent: "hash-agent/1.0",
          },
          sources: [expectedSource],
        },
      },
    });
    expect(hashEntity.linkData).toEqual({
      leftEntityId: `${webUuid}~${leftEntityUuid}`,
      rightEntityId: `${webUuid}~${rightEntityUuid}`,
      leftEntityConfidence: 1,
      leftEntityProvenance: { sources: [expectedSource] },
      rightEntityConfidence: 0.75,
    });
    expect("rightEntityProvenance" in hashEntity.linkData!).toBe(false);
    expect(hashEntity.propertyMetadata([baseUrlA])).toEqual({
      metadata: {
        confidence: 1,
        dataTypeId:
          "https://blockprotocol.org/@blockprotocol/types/data-type/number/v/1",
      },
    });
    expect(new HashLinkEntity(hashEntity).linkData).toEqual(
      hashEntity.linkData,
    );
  });

  test("converts all origin types, actor types, and source types", () => {
    const originCases = [
      [
        opaque("::graph::types::provenance::WebAppOriginType", {
          web_app: null,
        }),
        { type: "web-app" },
      ],
      [
        opaque("::graph::types::provenance::MobileAppOriginType", {
          mobile_app: null,
        }),
        { type: "mobile-app" },
      ],
      [
        opaque("::graph::types::provenance::BrowserExtensionOriginType", {
          browser_extension: null,
        }),
        { type: "browser-extension" },
      ],
      [
        opaque("::graph::types::provenance::ApiOriginType", { api: null }),
        { type: "api" },
      ],
      [
        opaque("::graph::types::provenance::FlowOriginType", {
          step_ids: new Value.List([]),
        }),
        { type: "flow" },
      ],
      [
        opaque("::graph::types::provenance::MigrationOriginType", {
          migration: null,
        }),
        { type: "migration" },
      ],
      [
        opaque("::graph::types::provenance::ExternalOriginType", {
          external: null,
        }),
        { type: "external" },
      ],
    ] as const;

    const makeEmptySource = <const Name extends string, T>(
      typeOpaque: Value.Opaque<Name, T>,
    ) =>
      opaque("::graph::types::provenance::SourceProvenance", {
        authors: new Value.List([]),
        entity_id: none(),
        first_published: none(),
        last_updated: none(),
        loaded_at: none(),
        location: none(),
        type: typeOpaque,
      });

    for (const [hashqlOriginType, expectedOrigin] of originCases) {
      const base = createMinimalHashqlEntity();
      const baseProvenance = base.value.metadata.value.provenance.value;
      const baseEdition = baseProvenance.edition.value;
      const baseProvided = baseEdition.provided.value;

      const entityWithOrigin: HashqlEntity = opaque(
        "::graph::types::knowledge::entity::Entity",
        {
          ...base.value,
          metadata: opaque(
            "::graph::types::knowledge::entity::EntityMetadata",
            {
              ...base.value.metadata.value,
              provenance: opaque(
                "::graph::types::knowledge::entity::EntityProvenance",
                {
                  ...baseProvenance,
                  edition: opaque(
                    "::graph::types::knowledge::entity::EntityEditionProvenance",
                    {
                      ...baseEdition,
                      provided: opaque(
                        "::graph::types::knowledge::entity::ProvidedEntityEditionProvenance",
                        {
                          ...baseProvided,
                          actor_type: opaque(
                            "::graph::types::principal::actor::UserActorType",
                            { user: null },
                          ),
                          origin: opaque(
                            "::graph::types::provenance::OriginProvenance",
                            {
                              ...baseProvided.origin.value,
                              type: hashqlOriginType,
                            },
                          ),
                          sources: new Value.List([
                            makeEmptySource(
                              opaque(
                                "::graph::types::provenance::DocumentSourceType",
                                { document: null },
                              ),
                            ),
                            makeEmptySource(
                              opaque(
                                "::graph::types::provenance::IntegrationSourceType",
                                { integration: null },
                              ),
                            ),
                          ]),
                        },
                      ),
                    },
                  ),
                },
              ),
            },
          ),
        },
      );

      const converted = HashEntity.fromHashql(entityWithOrigin);
      expect(converted.metadata.provenance.edition.actorType).toBe("user");
      expect(converted.metadata.provenance.edition.origin).toEqual(
        expectedOrigin,
      );
      expect(converted.metadata.provenance.edition.sources).toEqual([
        { type: "document" },
        { type: "integration" },
      ]);
    }
  });

  test("omits metadata.properties when HashQL property metadata is null or empty", () => {
    for (const rawPropertyMetadata of [null, {}, new Value.Dict([])]) {
      const base = createMinimalHashqlEntity();
      const entityWithEmptyMetadata: HashqlEntity = opaque(
        "::graph::types::knowledge::entity::Entity",
        {
          ...base.value,
          metadata: opaque(
            "::graph::types::knowledge::entity::EntityMetadata",
            {
              ...base.value.metadata.value,
              properties: opaque(
                "::graph::types::knowledge::entity::PropertyObjectMetadata",
                rawPropertyMetadata,
              ),
            },
          ),
        },
      );

      const converted = HashEntity.fromHashql(entityWithEmptyMetadata);
      expect("properties" in converted.metadata).toBe(false);
      expect(converted.propertiesMetadata).toEqual({ value: {} });
    }
  });

  test("preserves PropertyMap types and rejects non-entity HashQL values at compile time", () => {
    type PersonEntityTypeId = "https://hash.ai/@h/types/entity-type/person/v/1";
    type PersonProperties = {
      [baseUrlA]: number;
    };
    type PersonPropertyMap = {
      entityTypeIds: [PersonEntityTypeId];
      properties: PersonProperties;
      propertiesWithMetadata: PropertyObjectWithMetadata;
    };

    const minimalEntity = createMinimalHashqlEntity();

    const defaultEntity = HashEntity.fromHashql(minimalEntity);
    expectTypeOf(defaultEntity).toEqualTypeOf<
      HashEntity<TypeIdsAndPropertiesForEntity>
    >();

    const typedEntity = HashEntity.fromHashql<PersonPropertyMap>(minimalEntity);
    expectTypeOf(typedEntity).toEqualTypeOf<HashEntity<PersonPropertyMap>>();
    expectTypeOf(typedEntity.properties).toEqualTypeOf<PersonProperties>();

    const wrongOpaque = opaque("::core::uuid::Uuid", entityUuid);
    // @ts-expect-error fromHashql requires a HashQL Entity value
    const rejectNonEntity = () => HashEntity.fromHashql(wrongOpaque);
    expect(rejectNonEntity).toBeTypeOf("function");
  });

  test("throws on invalid HashQL payloads", () => {
    const base = createMinimalHashqlEntity();

    const entityWithInvalidTimestamp: HashqlEntity = opaque(
      "::graph::types::knowledge::entity::Entity",
      {
        ...base.value,
        metadata: opaque("::graph::types::knowledge::entity::EntityMetadata", {
          ...base.value.metadata.value,
          temporal_versioning: opaque(
            "::graph::types::knowledge::entity::TemporalMetadata",
            {
              ...base.value.metadata.value.temporal_versioning.value,
              decision_time: makeDecisionTime(
                makeInterval(100_000_000_000_000_000n),
              ),
            },
          ),
        }),
      },
    );
    expect(() => HashEntity.fromHashql(entityWithInvalidTimestamp)).toThrow(
      "Invalid HashQL timestamp value",
    );

    const entityWithPointerProperty: HashqlEntity = opaque(
      "::graph::types::knowledge::entity::Entity",
      {
        ...base.value,
        properties: { [baseUrlA]: new Value.Pointer(0) },
      },
    );
    expect(() => HashEntity.fromHashql(entityWithPointerProperty)).toThrow(
      "Cannot convert a HashQL function pointer to a JSON property value",
    );

    const entityWithNonStringDictKey: HashqlEntity = opaque(
      "::graph::types::knowledge::entity::Entity",
      {
        ...base.value,
        properties: {
          [baseUrlA]: new Value.Dict<Value.Value.Any, Value.Value.Any>([
            [1n, "value"],
          ]),
        },
      },
    );
    expect(() => HashEntity.fromHashql(entityWithNonStringDictKey)).toThrow(
      "Expected string key in HashQL dict",
    );
  });

  test("__proto__ nested dict key", () => {
    const base = createMinimalHashqlEntity();
    const structWithOwnProto: Readonly<Record<string, Value.Value.Any>> =
      Object.fromEntries<Value.Value.Any>([
        ["__proto__", { polluted: true }],
        ["label", "safe"],
      ]);

    const entityWithProtoKeys: HashqlEntity = opaque(
      "::graph::types::knowledge::entity::Entity",
      {
        ...base.value,
        properties: {
          [baseUrlA]: dict([
            ["__proto__", dict([["admin", true]])],
            ["ok", 1n],
          ]),
          [baseUrlB]: structWithOwnProto,
        },
      },
    );

    const converted = HashEntity.fromHashql(entityWithProtoKeys);
    const dictProperty = converted.properties[baseUrlA] as Record<
      string,
      unknown
    >;
    const structProperty = converted.properties[baseUrlB] as Record<
      string,
      unknown
    >;

    expect(Object.getPrototypeOf(dictProperty)).toBe(Object.prototype);
    expect(
      Object.getOwnPropertyDescriptor(dictProperty, "__proto__")?.value,
    ).toEqual({ admin: true });
    expect("admin" in dictProperty).toBe(false);
    expect(dictProperty.ok).toBe(1);

    expect(Object.getPrototypeOf(structProperty)).toBe(Object.prototype);
    expect(
      Object.getOwnPropertyDescriptor(structProperty, "__proto__")?.value,
    ).toEqual({ polluted: true });
    expect("polluted" in structProperty).toBe(false);
    expect(structProperty.label).toBe("safe");
  });
});
