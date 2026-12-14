/**
 * Frontend HashQL execution helpers targeting the `apps/hash-api` proxy at `${apiOrigin}/_api/hashql`.
 *
 * Browser callers authenticate through the existing Kratos session cookie (`credentials: "include"`), while Next.js SSR callers can forward the incoming `Cookie` header via `options.cookie`. HTTP redirects are rejected (`redirect: "error"`) so authentication failures fail explicitly rather than following a sign-in redirect.
 *
 * @module
 */
import { Array as $Array } from "effect";

import { HashEntity } from "@local/hash-graph-sdk/entity";
import { apiOrigin } from "@local/hash-isomorphic-utils/environment";
import { Client } from "@local/hashql";

import type { TypeIdsAndPropertiesForEntity } from "@blockprotocol/type-system";
import type { HashqlEntity } from "@local/hash-graph-sdk/entity";
import type { Program, Value } from "@local/hashql";

/** Per-request options forwarded to the HashQL HTTP transport. */
export type FrontendHashqlOptions = Client.RunOptions & {
  /** Aborts the in-flight request and rejects with the signal's reason. */
  readonly signal?: AbortSignal | undefined;
  /** Optional `Cookie` header forwarded from a Next.js SSR request. */
  readonly cookie?: string | undefined;
};

/**
 * Executes a HashQL program against `${apiOrigin}/_api/hashql`.
 *
 * Sends `credentials: "include"` and `redirect: "error"` on every request. When `options.cookie` is a non-empty string, forwards it as the `cookie` header for SSR requests; otherwise omits custom headers to avoid unnecessary browser CORS preflights.
 *
 * Preserves the exact input requirements and output value type of `program`. With `options.unsafePartialEntities`, the endpoint answers each entity with only the fields the evaluation fetched, and the output type is {@link Client.Output.PartialEntities} with every field of an entity optional. Rejects with a HashQL `ClientError` on construction, transport, HTTP, or diagnostic failure, or with `signal.reason` when aborted.
 */
export const runFrontendHashql = <
  P extends Program.Program.Any,
  const V extends Program.Value.Inputs<Program.Program.Inputs<P>>,
  const O extends FrontendHashqlOptions = Client.RunOptions.Whole,
>(
  program: P,
  values: V & Program.Value.Inputs.Exact<Program.Program.Inputs<P>, V>,
  options?: O,
): Promise<Client.Output.With<P, O>> => {
  const cookieHeader = options?.cookie;
  const requestInit: RequestInit = {
    credentials: "include",
    redirect: "error",
    ...(cookieHeader !== undefined && cookieHeader.length > 0
      ? { headers: { cookie: cookieHeader } }
      : {}),
  };

  // `runPromise` derives its output type from the options object it receives, which adds transport fields around `options`. TypeScript does not see that those fields leave `unsafePartialEntities` as the caller provided it.
  return Client.runPromise<P, V, Client.RunPromiseOptions>(program, values, {
    baseUrl: apiOrigin,
    signal: options?.signal,
    unsafePartialEntities: options?.unsafePartialEntities,
    requestInit,
  }) as Promise<Client.Output.With<P, O>>;
};

/**
 * Converts a HashQL entity list produced by `$.query.entities(...).collect()` into `HashEntity` instances via `HashEntity.fromHashql`.
 */
export const mapHashqlEntities = <
  PropertyMap extends TypeIdsAndPropertiesForEntity =
    TypeIdsAndPropertiesForEntity,
>(
  entities: Value.List<HashqlEntity>,
): HashEntity<PropertyMap>[] =>
  $Array.map(entities.members, (entity) =>
    HashEntity.fromHashql<PropertyMap>(entity),
  );
