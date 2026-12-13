import { Array as EffectArray, Option, Struct, pipe } from "effect";

import {
  convertHashqlActorEntityUuid,
  convertHashqlDraftId,
  convertHashqlEntityId,
  convertHashqlTimestamp,
  definedFields,
  fromHashqlOption,
  isOpaqueNamed,
  lookupOpaqueVariant,
  nonEmptyArray,
} from "./shared/primitives.js";

import type {
  HashqlActorType,
  HashqlEditionProvenance,
  HashqlEntityProvenance,
  HashqlLocation,
  HashqlOriginProvenance,
  HashqlOriginType,
  HashqlPropertyProvenance,
  HashqlSourceProvenance,
  HashqlSourceType,
  OpaqueName,
} from "./shared/primitives.js";
import type {
  ActorType,
  Brand,
  EntityEditionProvenance,
  EntityProvenance,
  Location,
  OriginProvenance,
  OriginType,
  PropertyProvenance,
  SourceProvenance,
  SourceType,
  Url,
} from "@blockprotocol/type-system";
import type { Value } from "@local/hashql";

const actorTypeByOpaqueName: Readonly<
  Record<OpaqueName<HashqlActorType>, ActorType>
> = {
  "::graph::types::principal::actor::UserActorType": "user",
  "::graph::types::principal::actor::MachineActorType": "machine",
  "::graph::types::principal::actor::AiActorType": "ai",
};

const convertHashqlActorType = (actorType: HashqlActorType): ActorType =>
  lookupOpaqueVariant(actorType, actorTypeByOpaqueName, "actor type");

type NonFlowHashqlOriginType = Exclude<
  HashqlOriginType,
  Value.Opaque<"::graph::types::provenance::FlowOriginType", unknown>
>;

type SimpleOriginTypeTag = Exclude<OriginType, { type: "flow" }>["type"];

const simpleOriginTypeTagByOpaqueName: Readonly<
  Record<OpaqueName<NonFlowHashqlOriginType>, SimpleOriginTypeTag>
> = {
  "::graph::types::provenance::WebAppOriginType": "web-app",
  "::graph::types::provenance::MobileAppOriginType": "mobile-app",
  "::graph::types::provenance::BrowserExtensionOriginType": "browser-extension",
  "::graph::types::provenance::ApiOriginType": "api",
  "::graph::types::provenance::MigrationOriginType": "migration",
  "::graph::types::provenance::ExternalOriginType": "external",
};

const convertHashqlOriginType = (originType: HashqlOriginType): OriginType => {
  if (isOpaqueNamed(originType, "::graph::types::provenance::FlowOriginType")) {
    return Struct.assign(
      { type: "flow" as const },
      definedFields({
        stepIds: nonEmptyArray(originType.value.step_ids.members),
      }),
    );
  }

  return {
    type: lookupOpaqueVariant(
      originType,
      simpleOriginTypeTagByOpaqueName,
      "origin type",
    ),
  };
};

const convertHashqlOriginProvenance = (
  origin: HashqlOriginProvenance,
): OriginProvenance => {
  const {
    type,
    id,
    version,
    semantic_version: semanticVersion,
    environment,
    device_id: deviceId,
    session_id: sessionId,
    api_key_public_id: apiKeyPublicId,
    user_agent: userAgent,
  } = origin.value;

  return Struct.assign(
    convertHashqlOriginType(type),
    definedFields({
      id: fromHashqlOption(id),
      version: fromHashqlOption(version),
      semanticVersion: pipe(
        fromHashqlOption(semanticVersion),
        Option.map(
          (semVer) => semVer.value as Brand<string, "SemanticVersion">,
        ),
      ),
      environment: fromHashqlOption(environment),
      deviceId: fromHashqlOption(deviceId),
      sessionId: fromHashqlOption(sessionId),
      apiKeyPublicId: fromHashqlOption(apiKeyPublicId),
      userAgent: pipe(
        fromHashqlOption(userAgent),
        Option.map((agent) => agent.value),
      ),
    }),
  );
};

const sourceTypeByOpaqueName: Readonly<
  Record<OpaqueName<HashqlSourceType>, SourceType>
> = {
  "::graph::types::provenance::WebpageSourceType": "webpage",
  "::graph::types::provenance::DocumentSourceType": "document",
  "::graph::types::provenance::IntegrationSourceType": "integration",
};

const convertHashqlSourceType = (sourceType: HashqlSourceType): SourceType =>
  lookupOpaqueVariant(sourceType, sourceTypeByOpaqueName, "source type");

const convertHashqlLocation = (location: HashqlLocation): Location =>
  definedFields({
    name: fromHashqlOption(location.value.name),
    uri: pipe(
      fromHashqlOption(location.value.uri),
      Option.map((uri) => uri.value as Url),
    ),
    description: fromHashqlOption(location.value.description),
  });

const convertHashqlSourceProvenance = (
  source: HashqlSourceProvenance,
): SourceProvenance => {
  const {
    type,
    entity_id: entityId,
    authors,
    location,
    first_published: firstPublished,
    last_updated: lastUpdated,
    loaded_at: loadedAt,
  } = source.value;

  return Struct.assign(
    { type: convertHashqlSourceType(type) },
    definedFields({
      entityId: pipe(
        fromHashqlOption(entityId),
        Option.map(convertHashqlEntityId),
      ),
      authors: nonEmptyArray(authors.members),
      location: pipe(
        fromHashqlOption(location),
        Option.map(convertHashqlLocation),
      ),
      firstPublished: pipe(
        fromHashqlOption(firstPublished),
        Option.map(convertHashqlTimestamp),
      ),
      lastUpdated: pipe(
        fromHashqlOption(lastUpdated),
        Option.map(convertHashqlTimestamp),
      ),
      loadedAt: pipe(
        fromHashqlOption(loadedAt),
        Option.map(convertHashqlTimestamp),
      ),
    }),
  );
};

export const convertHashqlPropertyProvenance = (
  provenance: HashqlPropertyProvenance,
): Option.Option<PropertyProvenance> =>
  pipe(
    EffectArray.map(
      provenance.value.sources.members,
      convertHashqlSourceProvenance,
    ),
    nonEmptyArray,
    Option.map((sources): PropertyProvenance => ({ sources })),
  );

const convertHashqlEditionProvenance = (
  edition: HashqlEditionProvenance,
): EntityEditionProvenance => {
  const {
    created_by_id: createdById,
    archived_by_id: archivedById,
    created_from_draft_id: createdFromDraftId,
    provided,
  } = edition.value;

  return Struct.assign(
    {
      createdById: convertHashqlActorEntityUuid(createdById),
      actorType: convertHashqlActorType(provided.value.actor_type),
      origin: convertHashqlOriginProvenance(provided.value.origin),
    },
    definedFields({
      archivedById: pipe(
        fromHashqlOption(archivedById),
        Option.map(convertHashqlActorEntityUuid),
      ),
      createdFromDraftId: pipe(
        fromHashqlOption(createdFromDraftId),
        Option.map(convertHashqlDraftId),
      ),
      sources: nonEmptyArray(
        EffectArray.map(
          provided.value.sources.members,
          convertHashqlSourceProvenance,
        ),
      ),
    }),
  );
};

export const convertHashqlEntityProvenance = (
  provenance: HashqlEntityProvenance,
): EntityProvenance => {
  const {
    created_by_id: createdById,
    created_at_transaction_time: createdAtTransactionTime,
    created_at_decision_time: createdAtDecisionTime,
    first_non_draft_created_at_transaction_time:
      firstNonDraftCreatedAtTransactionTime,
    first_non_draft_created_at_decision_time:
      firstNonDraftCreatedAtDecisionTime,
    deletion,
    edition,
  } = provenance.value;

  const deletionOption = fromHashqlOption(deletion);

  return Struct.assign(
    {
      createdById: convertHashqlActorEntityUuid(createdById),
      createdAtTransactionTime: convertHashqlTimestamp(
        createdAtTransactionTime.value,
      ),
      createdAtDecisionTime: convertHashqlTimestamp(
        createdAtDecisionTime.value,
      ),
      edition: convertHashqlEditionProvenance(edition),
    },
    definedFields({
      firstNonDraftCreatedAtTransactionTime: pipe(
        fromHashqlOption(firstNonDraftCreatedAtTransactionTime),
        Option.map((time) => convertHashqlTimestamp(time.value)),
      ),
      firstNonDraftCreatedAtDecisionTime: pipe(
        fromHashqlOption(firstNonDraftCreatedAtDecisionTime),
        Option.map((time) => convertHashqlTimestamp(time.value)),
      ),
      deletedById: Option.map(deletionOption, (deletionValue) =>
        convertHashqlActorEntityUuid(deletionValue.value.deleted_by_id),
      ),
      deletedAtTransactionTime: Option.map(deletionOption, (deletionValue) =>
        convertHashqlTimestamp(
          deletionValue.value.deleted_at_transaction_time.value,
        ),
      ),
      deletedAtDecisionTime: Option.map(deletionOption, (deletionValue) =>
        convertHashqlTimestamp(
          deletionValue.value.deleted_at_decision_time.value,
        ),
      ),
    }),
  );
};
