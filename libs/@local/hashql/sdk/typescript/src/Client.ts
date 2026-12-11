/**
 * The connection to the HashQL endpoint of a Graph API.
 *
 * {@link Client} is the service an Effect requires to reach the endpoint. {@link layer} provides it and reads the `HttpClient` from the context once, when Effect builds the layer, so an Effect that requires a {@link Client} does not require an `HttpClient` as well. The service's value is opaque: {@link Client.Shape} has no member a caller can name.
 *
 * @stability experimental
 * @since 0.1.0
 * @module
 */
import { Context, Effect, Layer } from "effect";
import { HttpApi, HttpApiClient } from "effect/http-api";

import * as internal from "./internal/hashql-client.js";

import type { HttpClient, HttpClientError } from "effect/http";

const Api: unique symbol = Symbol("~hashql/Client/Api");

/**
 * The connection to the HashQL endpoint of one Graph API.
 *
 * @category Models
 * @since 0.1.0
 */
export class Client extends Context.Service<Client, Client.Shape>()(
  "@local/hashql/Client",
) {}

export declare namespace Client {
  /**
   * The value of a {@link Client}, which only this package reads.
   *
   * `E` is every error its `HttpClient` fails a request with other than `HttpClientError`, and `R` is every service that `HttpClient` requires to send one.
   */
  export interface Shape<E = never, R = never> {
    readonly [Api]: internal.HashqlClient<E, R>;
  }
}

/**
 * Where a {@link Client} sends its requests, and through which `HttpClient`.
 *
 * @category Models
 * @since 0.1.0
 */
export interface Options {
  /** The address of the Graph API. The client appends the path of the endpoint to it. Without it the request URL is that path alone, and the `HttpClient` resolves it. */
  readonly baseUrl?: string | undefined;
  /** Changes the `HttpClient` of the context before the {@link Client} keeps it, such as to add the credentials of the caller to every request. */
  readonly transformClient?:
    | ((client: HttpClient.HttpClient) => HttpClient.HttpClient)
    | undefined;
}

/**
 * Where a {@link Client} sends its requests, and the `HttpClient` it sends them through.
 *
 * @category Models
 * @since 0.1.0
 */
export interface MakeWithOptions<E, R> {
  /** The `HttpClient` that sends every request of the {@link Client}. */
  readonly httpClient: HttpClient.HttpClient.With<E, R>;
  /** The address of the Graph API. The client appends the path of the endpoint to it. Without it the request URL is that path alone, and the `HttpClient` resolves it. */
  readonly baseUrl?: string | undefined;
}

const HashqlApi = internal.HashqlApi.annotate(HttpApi.RedactedNames, {
  headers: ["X-Session-Token"],
});

/**
 * Builds the value of a {@link Client} around the `HttpClient` of the context.
 *
 * Use {@link layer} to provide a {@link Client}. `make` serves a caller that builds its own layer.
 *
 * @category Constructors
 * @since 0.1.0
 */
export const make = (
  options?: Options,
): Effect.Effect<Client.Shape, never, HttpClient.HttpClient> =>
  HttpApiClient.make(HashqlApi, options).pipe(
    Effect.map((api) => Client.of({ [Api]: api })),
  );

/**
 * Builds the value of a {@link Client} around a given `HttpClient`.
 *
 * The Effect requires nothing from the context. The value keeps what the `HttpClient` adds to a request: an error other than `HttpClientError`, and every service it requires. For the `HttpClient` of the context both are `never`, which is the value a {@link Client} holds.
 *
 * @category Constructors
 * @since 0.1.0
 */
export const makeWith = <E, R>(
  options: MakeWithOptions<E, R>,
): Effect.Effect<
  Client.Shape<Exclude<E, HttpClientError.HttpClientError>, R>
> =>
  HttpApiClient.makeWith(HashqlApi, options).pipe(
    Effect.map((api) => ({ [Api]: api })),
  );

/**
 * Provides a {@link Client} that sends its requests through the `HttpClient` of the context.
 *
 * @example <caption>Reach a local Graph API with `fetch`.</caption>
 * ```ts
 * import { Client } from "@local/hashql";
 * import { Layer } from "effect";
 * import { FetchHttpClient } from "effect/http";
 *
 * const GraphClient = Client.layer({ baseUrl: "http://localhost:4000" }).pipe(
 *   Layer.provide(FetchHttpClient.layer),
 * );
 * ```
 *
 * @category Constructors
 * @since 0.1.0
 */
export const layer = (
  options?: Options,
): Layer.Layer<Client, never, HttpClient.HttpClient> =>
  Layer.effect(Client, make(options));
