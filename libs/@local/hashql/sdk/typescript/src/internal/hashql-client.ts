/**
 * Effect HTTP client for the Graph internal `/_api/hashql` endpoint, backed by the generated {@link HashqlApi} contract.
 *
 * @internal
 */
import { HttpApiClient } from "effect/http-api";

import { HashqlApi } from "./hashql-api.gen.js";

import type { Effect } from "effect";
import type { HttpClient, HttpClientError } from "effect/http";

export * from "./hashql-api.gen.js";

/** Typed Effect client for the Graph `/_api/hashql` endpoint. */
export type HashqlClient<E = never, R = never> = HttpApiClient.ForApi<
  typeof HashqlApi,
  E,
  R
>;

/** Options for {@link make}. */
export interface MakeOptions {
  readonly baseUrl?: string | undefined;
  readonly transformClient?:
    | ((client: HttpClient.HttpClient) => HttpClient.HttpClient)
    | undefined;
}

/** Options for {@link makeWith}. */
export interface MakeWithOptions<E, R> {
  readonly httpClient: HttpClient.HttpClient.With<E, R>;
  readonly baseUrl?: string | undefined;
}

/** Builds a {@link HashqlClient} using the `HttpClient` service from the Effect context. */
export const make = (
  options?: MakeOptions,
): Effect.Effect<HashqlClient, never, HttpClient.HttpClient> =>
  HttpApiClient.make(HashqlApi, options);

/** Builds a {@link HashqlClient} using an explicitly supplied `HttpClient`. */
export const makeWith = <E, R>(
  options: MakeWithOptions<E, R>,
): Effect.Effect<
  HashqlClient<Exclude<E, HttpClientError.HttpClientError>, R>
> => HttpApiClient.makeWith(HashqlApi, options);
