/**
 * The generated {@link HashqlApi} contract of the Graph internal `/_api/hashql` endpoint, with the request and the response decoder of its one operation.
 *
 * @internal
 */
import { Effect, Result, Schema } from "effect";
import { HttpClientRequest } from "effect/http";
import { HttpApiClient } from "effect/http-api";

import * as Diagnostic from "../Diagnostic.js";
import { HashqlApi } from "./hashql-api.gen.js";
import * as Wire from "./wire.js";

import type * as Value from "../Value.js";
import type { HashQlRequest, QueryHashqlHeaders } from "./hashql-api.gen.js";
import type { HttpClientError, HttpClientResponse } from "effect/http";

export * from "./hashql-api.gen.js";

/** The J-Expr text of each member of a request body. */
export type RequestText = { readonly [Member in keyof HashQlRequest]: string };

const path = HttpApiClient.urlBuilder(HashqlApi).queryHashql();

// The answer keeps the HashQL kind of each value, which is what tells an opaque value from the value it wraps.
const headers: { readonly [Name in keyof QueryHashqlHeaders]?: string } = {
  "Json-Compat": "false",
};

// The answer has each entity with the fields the evaluation of the query fetched, and without the others.
const partialEntitiesHeaders: typeof headers = {
  ...headers,
  "Partial-Entities": "true",
};

/** What a request asks of the endpoint besides the evaluation of its query. */
export interface RequestOptions {
  /** Whether the endpoint answers an entity with only the fields the evaluation of the query fetched. */
  readonly partialEntities: boolean;
}

/**
 * Builds the request that runs a query.
 *
 * It assembles the body from text, because HashQL tells an integer from a float by its spelling and an integer has 128 bits, and a JavaScript number keeps neither `1.0` nor an integer past 2^53.
 */
// oxlint-disable-next-line effecttsgo/missing-pipeable-signature -- builds one request
export const request = (
  { inputs, query }: RequestText,
  { partialEntities }: RequestOptions,
): HttpClientRequest.HttpClientRequest =>
  HttpClientRequest.post(path, {
    headers: partialEntities ? partialEntitiesHeaders : headers,
  }).pipe(
    HttpClientRequest.bodyText(
      `{"inputs":${inputs},"query":${query}}`,
      "application/json",
    ),
  );

const decodeAdvisories = Schema.decodeEffect(Schema.Array(Diagnostic.Advisory));

const decodeDocumented = HttpApiClient.decodeResponse(HashqlApi, {
  group: "default",
  endpoint: "queryHashql",
});

const describe = (issue: Wire.Issue): string =>
  issue._tag === "Malformed"
    ? issue.message
    : "Expected every integer to be within 2^53, because this runtime rounds any other while it parses JSON";

// Reads the text of the response a second time, for an answer that holds an integer `JSON.parse` has rounded.
const decodeExact = (
  response: HttpClientResponse.HttpClientResponse,
): Effect.Effect<Value.Value.Any, HttpClientError.HttpClientError | string> =>
  Effect.flatMap(response.text, (text) =>
    Wire.exact(text).pipe(
      Result.flatMap(Wire.decode),
      Result.mapError(describe),
      Effect.fromResult,
    ),
  );

/**
 * Decodes the value of an answer into its host value.
 *
 * `JSON.parse` rounds an integer past 2^53, and only an answer that holds one goes through {@link decodeExact}. Its reviver made `JSON.parse` five times slower on a 12 MB answer under Node.js 22.
 */
const decodeValue = (
  response: HttpClientResponse.HttpClientResponse,
  value: Schema.Json,
): Effect.Effect<Value.Value.Any, HttpClientError.HttpClientError | string> =>
  Result.match(Wire.decode(value), {
    onSuccess: Effect.succeed,
    onFailure: (issue) => {
      if (issue._tag === "Inexact") {
        return decodeExact(response);
      }

      return Effect.fail(issue.message);
    },
  });

/** An answer of the endpoint, with its value and its advisories decoded. */
export interface Answer {
  readonly value: Value.Value.Any;
  readonly advisories: readonly Diagnostic.Advisory[];
}

/** Every failure of {@link decode}: the decoded value of a documented error response, and an `HttpClientError`, a `SchemaError` or a description for any other response it cannot decode. */
export type DecodeFailure =
  | Effect.Error<ReturnType<typeof decodeDocumented>>
  | string;

/** Decodes a response with the schemas the endpoint documents for its status and media type, the value of an answer into its host value and its advisories into {@link Diagnostic.Advisory}. It fails with the decoded value of an error status. */
export const decode = (
  response: HttpClientResponse.HttpClientResponse,
): Effect.Effect<Answer, DecodeFailure> =>
  Effect.flatMap(decodeDocumented(response), ({ value, advisories }) =>
    Effect.all({
      value: decodeValue(response, value),
      advisories: decodeAdvisories(advisories),
    }),
  );
