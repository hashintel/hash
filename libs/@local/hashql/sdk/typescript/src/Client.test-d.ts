/**
 * Static checks for running a program: what a run takes from the program, and what it fails with and requires for each client.
 *
 * @module
 */
import { Schema } from "effect";
import { describe, expectTypeOf, test } from "vitest";

import * as Client from "./Client.js";
import * as Expression from "./Program/Expression.js";
import { Namespace, Query, program } from "./Program/index.js";
import * as Prelude from "./Program/Prelude.js";

import type { ClientError } from "./ClientError.js";
import type * as Diagnostic from "./Diagnostic.js";
import type { Inputs, Program } from "./Program/index.js";
import type * as Value from "./Value.js";
import type { Effect } from "effect";
import type { HttpClient, HttpClientError } from "effect/http";

const query = program(
  Expression.Structural.tuple([
    Expression.input("count", BigInt),
    Expression.input("ratio", Number, 1),
  ]),
);

/** The answer of a run of {@link query}. */
interface Answer {
  readonly value: readonly [bigint, number | bigint];
  readonly advisories: readonly Diagnostic.Advisory[];
}

// oxlint-disable-next-line unicorn/throw-new-error -- false positive
class Offline extends Schema.TaggedError<Offline>()("Offline", {}) {}

interface Proxy {
  readonly address: string;
}

declare const graph: Expression.Expression<
  Query.Graph<Query.Entity>,
  Inputs.Empty
>;
declare const flag: boolean;
declare const either:
  | { readonly baseUrl: string }
  | { readonly baseUrl: string; readonly unsafePartialEntities: true };

describe("run", () => {
  test("service", () => {
    expectTypeOf(Client.run(query, { count: 1n })).toEqualTypeOf<
      Effect.Effect<Answer, ClientError, Client.Client>
    >();
  });

  test("output", () => {
    const { List } = Prelude.builtin.types;
    const { Uuid } = Namespace.modules(Prelude.builtin).core.uuid.types;
    const rows = program(
      Expression.Structural.struct({
        id: Expression.input("id", Uuid),
        tags: Expression.input("tags", List(String)),
      }),
    );

    type Row = Client.Output.Of<typeof rows>["value"];

    expectTypeOf<Row["id"]>().toEqualTypeOf<
      Value.Opaque<"::core::uuid::Uuid", string>
    >();
    expectTypeOf<Row["tags"]>().toEqualTypeOf<Value.List<string>>();
    expectTypeOf<
      Client.Output.Of<typeof rows | typeof query>["value"]
    >().toEqualTypeOf<Row | readonly [bigint, number | bigint]>();
    // A program whose type TypeScript does not know answers any value.
    expectTypeOf<
      Client.Output.Of<Program.Any>["value"]
    >().toEqualTypeOf<Value.Value.Any>();
  });

  test("partial_entities", () => {
    const rows = program(Query.collect(graph));

    type Whole = Client.Output.Of<typeof rows>;
    type Partial = Client.Output.PartialEntities<Program.Type<typeof rows>>;
    type Fields = Partial["value"]["members"][number]["value"];

    expectTypeOf<Whole>().not.toEqualTypeOf<Partial>();
    expectTypeOf<Whole>().toExtend<Partial>();
    expectTypeOf<Fields["metadata"]>().toEqualTypeOf<
      | Value.Value.PartialEntities<
          Program.Type<typeof rows>
        >["members"][number]["value"]["metadata"]
      | undefined
    >();
    expectTypeOf<
      NonNullable<
        NonNullable<Fields["metadata"]>["value"]["record_id"]
      >["value"]["entity_id"]
    >().toBeNullable();

    expectTypeOf(Client.run(rows, {})).toEqualTypeOf<
      Effect.Effect<Whole, ClientError, Client.Client>
    >();
    expectTypeOf(Client.run(rows, {}, {})).toEqualTypeOf<
      Effect.Effect<Whole, ClientError, Client.Client>
    >();
    expectTypeOf(
      Client.run(rows, {}, { unsafePartialEntities: false }),
    ).toEqualTypeOf<Effect.Effect<Whole, ClientError, Client.Client>>();
    expectTypeOf(
      Client.run(rows, {}, { unsafePartialEntities: true }),
    ).toEqualTypeOf<Effect.Effect<Partial, ClientError, Client.Client>>();
    // A flag TypeScript does not know gives the partial type, which a whole entity also has.
    expectTypeOf(
      Client.run(rows, {}, { unsafePartialEntities: flag }),
    ).toEqualTypeOf<Effect.Effect<Partial, ClientError, Client.Client>>();
    expectTypeOf(
      Client.runPromise(
        rows,
        {},
        {
          baseUrl: "http://localhost:4000",
          unsafePartialEntities: true,
        },
      ),
    ).toEqualTypeOf<Promise<Partial>>();
    expectTypeOf(
      Client.runPromise(rows, {}, { baseUrl: "http://localhost:4000" }),
    ).toEqualTypeOf<Promise<Whole>>();
    // Explicit type arguments without `O` still accept `baseUrl` and return whole entities.
    expectTypeOf(
      Client.runPromise<typeof query, { readonly count: bigint }>(
        query,
        { count: 1n },
        { baseUrl: "http://localhost:4000" },
      ),
    ).toEqualTypeOf<Promise<Answer>>();
    // A union of option types distributes to the union of their output types.
    expectTypeOf(Client.runPromise(rows, {}, either)).toEqualTypeOf<
      Promise<Whole | Partial>
    >();
    // A program without an entity answers the same value either way.
    expectTypeOf(
      Client.run(query, { count: 1n }, { unsafePartialEntities: true }),
    ).toEqualTypeOf<Effect.Effect<Answer, ClientError, Client.Client>>();
  });

  test("inputs", () => {
    // @ts-expect-error `count` has no default.
    expectTypeOf(Client.run(query, { ratio: 0.5 })).toBeObject();
    // @ts-expect-error `count` is an Integer.
    expectTypeOf(Client.run(query, { count: 1 })).toBeObject();
    // @ts-expect-error The program has no input `limit`.
    expectTypeOf(Client.run(query, { count: 1n, limit: 1n })).toBeObject();
  });
});

describe("diagnostics", () => {
  test("reason", () => {
    expectTypeOf<
      Extract<
        ClientError["reason"],
        { readonly _tag: "Diagnostics" }
      >["diagnostics"]
    >().toEqualTypeOf<readonly Diagnostic.Diagnostic[]>();
  });

  test("advisory", () => {
    expectTypeOf<Diagnostic.Advisory>().toExtend<Diagnostic.Diagnostic>();
    expectTypeOf<Diagnostic.Diagnostic>().not.toExtend<Diagnostic.Advisory>();
  });
});

declare const plain: HttpClient.HttpClient;
declare const proxied: HttpClient.HttpClient.With<
  HttpClientError.HttpClientError | Offline,
  Proxy
>;

describe("runWith", () => {
  test("plain_client", () => {
    const client = Client.makeWith({ httpClient: plain });
    expectTypeOf(client).toEqualTypeOf<Client.Client.Shape>();
    expectTypeOf(Client.runWith(client)(query, { count: 1n })).toEqualTypeOf<
      Effect.Effect<Answer, ClientError>
    >();
  });

  test("client_error_and_requirement", () => {
    const client = Client.makeWith({ httpClient: proxied });
    expectTypeOf(Client.runWith(client)(query, { count: 1n })).toEqualTypeOf<
      Effect.Effect<Answer, ClientError | Offline, Proxy>
    >();
  });
});

describe("runPromise", () => {
  test("inputs", () => {
    expectTypeOf(Client.runPromise(query, { count: 1n })).toEqualTypeOf<
      Promise<Answer>
    >();
    // @ts-expect-error `count` has no default.
    expectTypeOf(Client.runPromise(query, {})).toBeObject();
  });
});
