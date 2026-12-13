import { Array as EffectArray, Option, Struct, pipe } from "effect";

import { ontologyTypeRecordIdToVersionedUrl } from "@blockprotocol/type-system";

import {
  convertHashqlProperties,
  convertHashqlPropertyObjectMetadata,
} from "./from-hashql/property-metadata.js";
import {
  convertHashqlEntityProvenance,
  convertHashqlPropertyProvenance,
} from "./from-hashql/provenance.js";
import {
  convertHashqlEntityId,
  convertHashqlTimestamp,
  definedFields,
  fromHashqlOption,
  isOpaqueNamed,
  unexpectedOpaque,
} from "./from-hashql/shared/primitives.js";

import type {
  HashqlConfidence,
  HashqlEntity,
  HashqlLinkData,
  HashqlTemporalEndBound,
  HashqlTemporalInterval,
  HashqlVersionedUrl,
} from "./from-hashql/shared/primitives.js";
import type {
  BaseUrl,
  Confidence,
  EntityEditionId,
  LeftClosedTemporalInterval,
  LinkData,
  OntologyTypeVersion,
  VersionedUrl,
} from "@blockprotocol/type-system";
import type { Entity as GraphApiEntity } from "@local/hash-graph-client";

export type { HashqlEntity } from "./from-hashql/shared/primitives.js";

const convertHashqlConfidence = (confidence: HashqlConfidence): Confidence =>
  Number(confidence.value) as Confidence;

const convertHashqlVersionedUrl = (
  versionedUrl: HashqlVersionedUrl,
): VersionedUrl =>
  ontologyTypeRecordIdToVersionedUrl({
    baseUrl: versionedUrl.value.base_url.value.value as BaseUrl,
    version: versionedUrl.value.version.value as OntologyTypeVersion,
  });

const convertHashqlTemporalEndBound = (
  end: HashqlTemporalEndBound,
): LeftClosedTemporalInterval["end"] => {
  const { name } = end;

  if (isOpaqueNamed(end, "::graph::temporal::ExclusiveTemporalBound")) {
    return {
      kind: "exclusive",
      limit: convertHashqlTimestamp(end.value),
    };
  }

  if (isOpaqueNamed(end, "::graph::temporal::UnboundedTemporalBound")) {
    return { kind: "unbounded" };
  }

  return unexpectedOpaque(end, name, "temporal end bound");
};

const convertHashqlTemporalInterval = (
  interval: HashqlTemporalInterval,
): LeftClosedTemporalInterval => ({
  start: {
    kind: "inclusive",
    limit: convertHashqlTimestamp(interval.value.start.value),
  },
  end: convertHashqlTemporalEndBound(interval.value.end),
});

const convertHashqlLinkData = (linkData: HashqlLinkData): LinkData => {
  const {
    left_entity_id: leftEntityId,
    right_entity_id: rightEntityId,
    left_entity_confidence: leftEntityConfidence,
    left_entity_provenance: leftEntityProvenance,
    right_entity_confidence: rightEntityConfidence,
    right_entity_provenance: rightEntityProvenance,
  } = linkData.value;

  return Struct.assign(
    {
      leftEntityId: convertHashqlEntityId(leftEntityId),
      rightEntityId: convertHashqlEntityId(rightEntityId),
    },
    definedFields({
      leftEntityConfidence: pipe(
        fromHashqlOption(leftEntityConfidence),
        Option.map(convertHashqlConfidence),
      ),
      leftEntityProvenance:
        convertHashqlPropertyProvenance(leftEntityProvenance),
      rightEntityConfidence: pipe(
        fromHashqlOption(rightEntityConfidence),
        Option.map(convertHashqlConfidence),
      ),
      rightEntityProvenance: convertHashqlPropertyProvenance(
        rightEntityProvenance,
      ),
    }),
  );
};

export const convertHashqlEntity = (entity: HashqlEntity): GraphApiEntity => {
  const {
    metadata: hashqlMetadata,
    properties: hashqlProperties,
    link_data: hashqlLinkData,
  } = entity.value;

  const {
    record_id: recordId,
    temporal_versioning: temporalVersioning,
    entity_type_ids: entityTypeIds,
    archived,
    read_only: readOnly,
    provenance,
    confidence,
    properties: propertiesMetadata,
  } = hashqlMetadata.value;

  const convertedMetadata: GraphApiEntity["metadata"] = Struct.assign(
    {
      recordId: {
        entityId: convertHashqlEntityId(recordId.value.entity_id),
        editionId: recordId.value.edition_id.value.value as EntityEditionId,
      },
      temporalVersioning: {
        decisionTime: convertHashqlTemporalInterval(
          temporalVersioning.value.decision_time.value,
        ),
        transactionTime: convertHashqlTemporalInterval(
          temporalVersioning.value.transaction_time.value,
        ),
      },
      entityTypeIds: EffectArray.map(
        entityTypeIds.members,
        convertHashqlVersionedUrl,
      ),
      archived,
      readOnly,
      provenance: convertHashqlEntityProvenance(provenance),
    },
    definedFields({
      confidence: pipe(
        fromHashqlOption(confidence),
        Option.map(convertHashqlConfidence),
      ),
      properties: convertHashqlPropertyObjectMetadata(propertiesMetadata),
    }),
  );

  return Struct.assign(
    {
      metadata: convertedMetadata,
      properties: convertHashqlProperties(hashqlProperties),
    },
    definedFields({
      linkData: pipe(
        fromHashqlOption(hashqlLinkData),
        Option.map(convertHashqlLinkData),
      ),
    }),
  );
};
