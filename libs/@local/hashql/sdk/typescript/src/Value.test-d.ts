/**
 * Static checks for the host type of a value: what each HashQL type evaluates to.
 *
 * @module
 */
import { describe, expectTypeOf, test } from "vitest";

import type * as Type from "./Type.js";
import type * as Value from "./Value.js";

type Uuid = Type.Opaque<"Uuid", Type.PrimitiveString>;
type Tags = Type.List<Type.PrimitiveString>;

/** The host type of a struct with the fields `F`, which no primitive is a value of. */
// oxlint-disable-next-line typescript/no-restricted-types -- the type `Value` gives a struct excludes the primitives this way
type Record<F> = F & object;

describe("value", () => {
  test("primitives", () => {
    expectTypeOf<Value.Value<Type.PrimitiveInteger>>().toEqualTypeOf<bigint>();
    expectTypeOf<Value.Value<Type.PrimitiveNumber>>().toEqualTypeOf<
      number | bigint
    >();
    expectTypeOf<Value.Value<Type.PrimitiveNull>>().toEqualTypeOf<null>();
    expectTypeOf<Value.Value<Type.Never>>().toEqualTypeOf<never>();
  });

  test("collections", () => {
    expectTypeOf<Value.Value<Tags>>().toEqualTypeOf<Value.List<string>>();
    expectTypeOf<Value.Value<Type.List<Tags>>>().toEqualTypeOf<
      Value.List<Value.List<string>>
    >();
    expectTypeOf<
      Value.Value<Type.Dict<Type.PrimitiveString, Type.PrimitiveNumber>>
    >().toEqualTypeOf<Value.Dict<string, number | bigint>>();
  });

  test("opaque", () => {
    expectTypeOf<Value.Value<Uuid>>().toEqualTypeOf<
      Value.Opaque<"Uuid", string>
    >();
    expectTypeOf<Value.Value<Type.List<Uuid>>>().toEqualTypeOf<
      Value.List<Value.Opaque<"Uuid", string>>
    >();
    expectTypeOf<
      Value.Value<Type.Opaque<"Other", Type.PrimitiveString>>
    >().not.toExtend<Value.Value<Uuid>>();
  });

  test("struct_and_tuple", () => {
    type Row = Value.Value<
      Type.Struct<{
        readonly id: Uuid;
        readonly pair: Type.Tuple<[Type.PrimitiveBoolean, Tags]>;
      }>
    >;

    expectTypeOf<Row["id"]>().toEqualTypeOf<Value.Opaque<"Uuid", string>>();
    expectTypeOf<Row["pair"]>().toEqualTypeOf<
      readonly [boolean, Value.List<string>]
    >();
  });

  test("union_and_unknown", () => {
    expectTypeOf<
      Value.Value<Type.Union<[Type.PrimitiveInteger, Tags]>>
    >().toEqualTypeOf<bigint | Value.List<string>>();
    expectTypeOf<Value.Value<Type.Unknown>>().toEqualTypeOf<Value.Value.Any>();
    expectTypeOf<Value.Value<Tags>>().toExtend<Value.Value.Any>();
  });

  test("erased", () => {
    expectTypeOf<Value.Value<Type.Any>>().toEqualTypeOf<Value.Value.Any>();
    expectTypeOf<Value.Value<Type.List.Any>>().toEqualTypeOf<
      Value.List<Value.Value.Any>
    >();
    expectTypeOf<Value.Value<Type.Dict.Any>>().toEqualTypeOf<
      Value.Dict<Value.Value.Any, Value.Value.Any>
    >();
    expectTypeOf<Value.Value<Type.Opaque.Any>>().toEqualTypeOf<
      Value.Opaque<string | symbol, Value.Value.Any>
    >();
    expectTypeOf<Value.Value<Type.Tuple.Any>>().toEqualTypeOf<
      null | readonly Value.Value.Any[]
    >();
    expectTypeOf<
      Value.Value<Type.Union.Any>
    >().toEqualTypeOf<Value.Value.Any>();
    expectTypeOf<
      Value.Value<Type.Struct<{ readonly field: Type.Any }>>["field"]
    >().toEqualTypeOf<Value.Value.Any>();
    expectTypeOf<
      Value.Value<Type.Struct.Any>[string]
    >().toEqualTypeOf<Value.Value.Any>();
  });

  test("empty_tuple", () => {
    expectTypeOf<Value.Value<Type.Tuple<[]>>>().toEqualTypeOf<
      null | readonly []
    >();
    expectTypeOf<Value.Value<Type.Tuple<readonly []>>>().toEqualTypeOf<
      null | readonly []
    >();
    expectTypeOf<
      Value.Value<Type.Tuple<[Type.PrimitiveString]>>
    >().toEqualTypeOf<readonly [string]>();
  });

  test("function", () => {
    expectTypeOf<
      Value.Value<Type.Function<[Type.PrimitiveString], Type.PrimitiveString>>
    >().toEqualTypeOf<
      readonly [pointer: Value.Pointer, environment: Value.Value.Any]
    >();
    expectTypeOf<Value.Pointer>().toExtend<Value.Value.Any>();
  });

  test("partial_entities", () => {
    type Version = Type.Struct<{ readonly version: Type.PrimitiveString }>;
    type Start = Type.Struct<{ readonly start: Type.PrimitiveInteger }>;
    type Entity = Type.Opaque<
      "::graph::types::knowledge::entity::Entity",
      Type.Struct<{
        readonly properties: Type.Unknown;
        readonly metadata: Type.Opaque<
          "Metadata",
          Type.Struct<{
            readonly record_id: Type.Struct<{ readonly edition_id: Uuid }>;
            readonly entity_type_ids: Type.List<Version>;
            readonly interval: Type.Tuple<[Start]>;
          }>
        >;
      }>
    >;
    type Row = Type.Struct<{ readonly id: Uuid; readonly entity: Entity }>;
    type Partial = Value.Value.PartialEntities<Type.List<Row>>;

    // A field of the entity is optional, and so is a field of a struct inside it, behind a nominal type or not. A list and a tuple inside it keep their members whole. A struct outside the entity keeps its fields.
    expectTypeOf<Partial>().toEqualTypeOf<
      Value.List<
        Record<{
          readonly id: Value.Opaque<"Uuid", string>;
          readonly entity: Value.Opaque<
            "::graph::types::knowledge::entity::Entity",
            Record<{
              readonly properties?: Value.Value.Any;
              readonly metadata?: Value.Opaque<
                "Metadata",
                Record<{
                  readonly record_id?: Record<{
                    readonly edition_id?: Value.Opaque<"Uuid", string>;
                  }>;
                  readonly entity_type_ids?: Value.List<Value.Value<Version>>;
                  readonly interval?: readonly [Value.Value<Start>];
                }>
              >;
            }>
          >;
        }>
      >
    >();
    // An entity with every field is a partial entity, and one without a field is no whole entity.
    expectTypeOf<Value.Value<Entity>>().toExtend<
      Value.Value.PartialEntities<Entity>
    >();
    expectTypeOf<Value.Value.PartialEntities<Entity>>().not.toExtend<
      Value.Value<Entity>
    >();
    // A type without an entity is unchanged, and so is the erased one.
    expectTypeOf<Value.Value.PartialEntities<Tags>>().toEqualTypeOf<
      Value.Value<Tags>
    >();
    expectTypeOf<
      Value.Value.PartialEntities<Type.Tuple<[Version, Type.List<Start>]>>
    >().toEqualTypeOf<Value.Value<Type.Tuple<[Version, Type.List<Start>]>>>();
    expectTypeOf<
      Value.Value.PartialEntities<Type.Any>
    >().toEqualTypeOf<Value.Value.Any>();
    expectTypeOf<
      Value.Value.PartialEntities<Type.Union<[Entity, Type.PrimitiveNull]>>
    >().toEqualTypeOf<Value.Value.PartialEntities<Entity> | null>();
  });

  test("recursive", () => {
    interface Tree {
      readonly _tag: "Struct";
      readonly fields: {
        readonly label: Type.PrimitiveString;
        readonly children: Type.List<Tree>;
      };
    }
    interface Pair {
      readonly _tag: "Tuple";
      readonly fields: readonly [Type.PrimitiveString, Type.List<Pair>];
    }

    expectTypeOf<Value.Value<Tree>["children"]>().toEqualTypeOf<
      Value.List<Value.Value<Tree>>
    >();
    expectTypeOf<
      Value.Value<Tree>["children"]["members"][number]["children"]["members"][number]["label"]
    >().toEqualTypeOf<string>();
    expectTypeOf<Value.Value<Pair>[1]>().toEqualTypeOf<
      Value.List<Value.Value<Pair>>
    >();
  });
});
