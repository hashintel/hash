/**
 * The generated {@link HashqlApi} contract of the Graph internal `/_api/hashql` endpoint, and the type of its Effect HTTP client.
 *
 * @internal
 */
import type { HashqlApi } from "./hashql-api.gen.js";
import type { HttpApiClient } from "effect/http-api";

export * from "./hashql-api.gen.js";

/** Typed Effect client for the Graph `/_api/hashql` endpoint. */
export type HashqlClient<E = never, R = never> = HttpApiClient.ForApi<
  typeof HashqlApi,
  E,
  R
>;
