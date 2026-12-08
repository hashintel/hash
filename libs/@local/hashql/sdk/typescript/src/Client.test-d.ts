/**
 * Static checks for running a program: what a run takes from the program, and what it fails with and requires for each client.
 *
 * @module
 */
import { Schema } from "effect";
import { describe, expectTypeOf, test } from "vitest";

import * as Client from "./Client.js";
import * as Expression from "./Program/Expression.js";
import { program } from "./Program/index.js";

import type { ClientError } from "./ClientError.js";
import type * as Diagnostic from "./Diagnostic.js";
import type { Effect } from "effect";
import type { HttpClient, HttpClientError } from "effect/http";

const query = program(
  Expression.Structural.tuple([
    Expression.input("count", BigInt),
    Expression.input("ratio", Number, 1),
  ]),
);

// oxlint-disable-next-line unicorn/throw-new-error -- false positive
class Offline extends Schema.TaggedError<Offline>()("Offline", {}) {}

interface Proxy {
  readonly address: string;
}

describe("run", () => {
  test("service", () => {
    expectTypeOf(Client.run(query, { count: 1n })).toEqualTypeOf<
      Effect.Effect<Client.Output, ClientError, Client.Client>
    >();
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
      Effect.Effect<Client.Output, ClientError>
    >();
  });

  test("client_error_and_requirement", () => {
    const client = Client.makeWith({ httpClient: proxied });
    expectTypeOf(Client.runWith(client)(query, { count: 1n })).toEqualTypeOf<
      Effect.Effect<Client.Output, ClientError | Offline, Proxy>
    >();
  });
});

describe("runPromise", () => {
  test("inputs", () => {
    expectTypeOf(Client.runPromise(query, { count: 1n })).toEqualTypeOf<
      Promise<Client.Output>
    >();
    // @ts-expect-error `count` has no default.
    expectTypeOf(Client.runPromise(query, {})).toBeObject();
  });
});
