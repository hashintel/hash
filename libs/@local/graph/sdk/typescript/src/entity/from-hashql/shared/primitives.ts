import {
  Array as EffectArray,
  Option,
  Record as EffectRecord,
  pipe,
} from "effect";

import {
  entityIdFromComponents,
  generateTimestamp,
} from "@blockprotocol/type-system";

import type {
  ActorEntityUuid,
  DraftId,
  EntityId,
  EntityUuid,
  Timestamp,
  WebId,
} from "@blockprotocol/type-system";
import type { Program, Value } from "@local/hashql";

export type HashqlEntity = Value.Value<Program.Query.Entity>;

export type HashqlEntityFields = HashqlEntity["value"];
export type HashqlEntityMetadata = HashqlEntityFields["metadata"];
export type HashqlEntityId =
  HashqlEntityMetadata["value"]["record_id"]["value"]["entity_id"];
export type HashqlDraftId = Extract<
  HashqlEntityId["value"]["draft_id"],
  Value.Opaque<"::core::option::Some", unknown>
>["value"];
export type HashqlVersionedUrl =
  HashqlEntityMetadata["value"]["entity_type_ids"] extends Value.List<
    infer UrlEntry
  >
    ? UrlEntry
    : never;
export type HashqlConfidence = Extract<
  HashqlEntityMetadata["value"]["confidence"],
  Value.Opaque<"::core::option::Some", unknown>
>["value"];
export type HashqlTemporalInterval =
  HashqlEntityMetadata["value"]["temporal_versioning"]["value"]["decision_time"]["value"];
export type HashqlTemporalEndBound = HashqlTemporalInterval["value"]["end"];
export type HashqlTimestamp = HashqlTemporalInterval["value"]["start"]["value"];
export type HashqlEntityProvenance =
  HashqlEntityMetadata["value"]["provenance"];
export type HashqlActorEntityUuid =
  HashqlEntityProvenance["value"]["created_by_id"];
export type HashqlEditionProvenance =
  HashqlEntityProvenance["value"]["edition"];
export type HashqlProvidedProvenance =
  HashqlEditionProvenance["value"]["provided"];
export type HashqlActorType = HashqlProvidedProvenance["value"]["actor_type"];
export type HashqlOriginProvenance =
  HashqlProvidedProvenance["value"]["origin"];
export type HashqlOriginType = HashqlOriginProvenance["value"]["type"];
export type HashqlSourceProvenance =
  HashqlProvidedProvenance["value"]["sources"] extends Value.List<infer Source>
    ? Source
    : never;
export type HashqlSourceType = HashqlSourceProvenance["value"]["type"];
export type HashqlLocation = Extract<
  HashqlSourceProvenance["value"]["location"],
  Value.Opaque<"::core::option::Some", unknown>
>["value"];
export type HashqlLinkData = Extract<
  HashqlEntityFields["link_data"],
  Value.Opaque<"::core::option::Some", unknown>
>["value"];
export type HashqlPropertyProvenance =
  HashqlLinkData["value"]["left_entity_provenance"];

export type OpaqueName<U> =
  U extends Value.Opaque<infer Name extends string, unknown> ? Name : never;

export type HashqlOption<T> =
  | Value.Opaque<"::core::option::None", null>
  | Value.Opaque<"::core::option::Some", T>;

export type OptionalFieldsFromOptions<
  S extends Readonly<Record<string, Option.Option<unknown>>>,
> = {
  [K in keyof S]?: S[K] extends Option.Option<infer A> ? A : never;
};

export const isOpaqueNamed = <
  U extends Value.Opaque<string | symbol, unknown>,
  const Name extends OpaqueName<U>,
>(
  opaque: U,
  name: Name,
): opaque is Extract<U, Value.Opaque<Name, unknown>> => opaque.name === name;

export const unexpectedOpaque = (
  _exhaustive: never,
  actualName: string,
  expectedKind: string,
): never => {
  throw new Error(
    `Unexpected HashQL ${expectedKind} opaque value '${actualName}'`,
  );
};

export const lookupOpaqueVariant = <
  U extends Value.Opaque<string | symbol, unknown>,
  O,
>(
  opaque: U,
  mapping: Readonly<Record<OpaqueName<U>, O>>,
  expectedKind: string,
): O =>
  EffectRecord.get(mapping as Readonly<Record<string, O>>, opaque.name).pipe(
    Option.getOrElse(() => {
      throw new Error(
        `Unexpected HashQL ${expectedKind} opaque value '${opaque.name}'`,
      );
    }),
  );

export const fromHashqlOption = <T>(
  option: HashqlOption<T>,
): Option.Option<T> => {
  const { name } = option;

  if (isOpaqueNamed(option, "::core::option::Some")) {
    return Option.some(option.value);
  }

  if (isOpaqueNamed(option, "::core::option::None")) {
    return Option.none();
  }

  return unexpectedOpaque(option, name, "Option");
};

export const nonEmptyArray = <A>(items: readonly A[]): Option.Option<A[]> =>
  EffectArray.isReadonlyArrayNonEmpty(items)
    ? Option.some(EffectArray.copy(items))
    : Option.none();

export const definedFields = <
  const S extends Readonly<Record<string, Option.Option<unknown>>>,
>(
  fields: S,
): OptionalFieldsFromOptions<S> => {
  const result: Record<string, unknown> = {};
  for (const [key, value] of EffectRecord.toEntries(fields)) {
    if (Option.isSome(value)) {
      result[key] = value.value;
    }
  }
  // Every key written comes from `fields[key]` with its `Option` unwrapped,
  // and `None` keys are omitted to match Rust's `skip_serializing_if`.
  return result as OptionalFieldsFromOptions<S>;
};

export const convertHashqlTimestamp = (
  timestamp: HashqlTimestamp,
): Timestamp => {
  const date = new Date(Number(timestamp.value));
  if (Number.isNaN(date.getTime())) {
    throw new Error(
      `Invalid HashQL timestamp value: ${timestamp.value.toString()}`,
    );
  }

  return generateTimestamp(date);
};

export const convertHashqlActorEntityUuid = (
  actorUuid: HashqlActorEntityUuid,
): ActorEntityUuid => actorUuid.value.value.value as ActorEntityUuid;

export const convertHashqlDraftId = (draftId: HashqlDraftId): DraftId =>
  draftId.value.value as DraftId;

export const convertHashqlEntityId = (entityId: HashqlEntityId): EntityId =>
  entityIdFromComponents(
    entityId.value.web_id.value.value.value as WebId,
    entityId.value.entity_uuid.value.value as EntityUuid,
    pipe(
      fromHashqlOption(entityId.value.draft_id),
      Option.map(convertHashqlDraftId),
      Option.getOrUndefined,
    ),
  );
