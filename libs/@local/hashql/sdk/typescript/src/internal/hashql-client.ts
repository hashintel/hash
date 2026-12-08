/**
 * The generated {@link HashqlApi} contract of the Graph internal `/_api/hashql` endpoint, with the request and the response decoder of its one operation.
 *
 * @internal
 */
import { Effect, Schema, flow } from "effect";
import { HttpClientRequest } from "effect/http";
import { HttpApiClient } from "effect/http-api";

import * as Diagnostic from "../Diagnostic.js";
import { HashqlApi } from "./hashql-api.gen.js";

import type { HashQlRequest, QueryHashqlHeaders } from "./hashql-api.gen.js";

export * from "./hashql-api.gen.js";

/** The J-Expr text of each member of a request body. */
export type RequestText = { readonly [Member in keyof HashQlRequest]: string };

const path = HttpApiClient.urlBuilder(HashqlApi).queryHashql();

// The answer keeps the HashQL kind of each value, which is what tells an opaque value from the value it wraps.
const headers: { readonly [Name in keyof QueryHashqlHeaders]?: string } = {
  "Json-Compat": "false",
};

/**
 * Builds the request that runs a query.
 *
 * It assembles the body from text, because HashQL tells an integer from a float by its spelling and takes an integer of any size, and a JavaScript number keeps neither `1.0` nor an integer past 2^53.
 */
export const request = ({
  inputs,
  query,
}: RequestText): HttpClientRequest.HttpClientRequest =>
  HttpClientRequest.post(path, { headers }).pipe(
    HttpClientRequest.bodyText(
      `{"inputs":${inputs},"query":${query}}`,
      "application/json",
    ),
  );

const decodeAdvisories = Schema.decodeEffect(Schema.Array(Diagnostic.Advisory));

/** Decodes a response with the schemas the endpoint documents for its status and media type, and the advisories of an answer into {@link Diagnostic.Advisory}. It fails with the decoded value of an error status. */
export const decode = flow(
  HttpApiClient.decodeResponse(HashqlApi, {
    group: "default",
    endpoint: "queryHashql",
  }),
  Effect.flatMap(({ value, advisories }) =>
    Effect.map(decodeAdvisories(advisories), (decoded) => ({
      value,
      advisories: decoded,
    })),
  ),
);

/** Every failure of {@link decode}: the decoded value of a documented error response, and an `HttpClientError` or a `SchemaError` for any other response it cannot decode. */
export type DecodeFailure = Effect.Error<ReturnType<typeof decode>>;
