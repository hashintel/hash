/**
 * The connection to the HashQL endpoint of a Graph API, and the functions that run a program through it.
 *
 * {@link Client} is the service an Effect requires to reach the endpoint. {@link layer} provides it and reads the `HttpClient` from the context once, when Effect builds the layer, so an Effect that requires a {@link Client} does not require an `HttpClient` as well. The service's value is opaque: {@link Client.Shape} has no member a caller can name.
 *
 * {@link run} sends a program with the values of its inputs and succeeds with the {@link Output} of the endpoint. Every failure is a {@link ClientError.ClientError}. {@link runPromise} does the same through `fetch` for a caller that does not use Effect.
 *
 * @stability experimental
 * @since 0.1.0
 * @module
 */
import { Context, Effect, Layer, Result, pipe } from "effect";
import {
  FetchHttpClient,
  Headers,
  HttpClient,
  HttpClientRequest,
} from "effect/http";

import * as ClientError from "./ClientError.js";
import * as internal from "./internal/hashql-client.js";
import * as Inputs from "./JExpr/Inputs.js";
import * as Program from "./Program/index.js";

import type * as Diagnostic from "./Diagnostic.js";
import type * as Type from "./Type.js";
import type * as Value from "./Value.js";
import type { HttpClientError } from "effect/http";

const Send: unique symbol = Symbol("~hashql/Client/Send");

// The header that carries the session of the caller. Effect prints `<redacted>` for it wherever it logs or traces the headers of a request.
const redactedHeaders = ["X-Session-Token"];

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
    readonly [Send]: (
      request: internal.RequestText,
      options: internal.RequestOptions,
    ) => Effect.Effect<Output.Any, ClientError.ClientError | E, R>;
  }
}

/**
 * What the endpoint answers for a program of type `T` that ran.
 *
 * @category Models
 * @since 0.1.0
 */
export interface Output<T extends Type.Any> {
  /** The value the program evaluates to. The Graph API checks the type of a program before it evaluates it, and a run takes `T` from that program without checking the value against it. */
  readonly value: Value.Value<T>;
  /** The diagnostics that did not fail the program. */
  readonly advisories: readonly Diagnostic.Advisory[];
}

export declare namespace Output {
  /** An output whose value has any type. */
  export interface Any {
    readonly value: Value.Value.Any;
    readonly advisories: readonly Diagnostic.Advisory[];
  }

  /**
   * What the endpoint answers for a program of type `T` to a run that asks for partial entities.
   *
   * It is an {@link Output} whose value has each entity with the fields the run fetched, as {@link Value.Value.PartialEntities} describes.
   */
  export interface PartialEntities<T extends Type.Any> {
    /** The value the program evaluates to, in which a field of an entity is absent unless the evaluation fetched it. */
    readonly value: Value.Value.PartialEntities<T>;
    /** The diagnostics that did not fail the program. */
    readonly advisories: readonly Diagnostic.Advisory[];
  }

  /** The {@link Output} of a run of program `P`. */
  export type Of<P> = Output<Program.Program.Type<P>>;

  /**
   * Output type for running program `P` with options `O`.
   *
   * Resolves to {@link Of} when `O` omits {@link RunOptions.unsafePartialEntities | `unsafePartialEntities`} or sets it to `false`, and to {@link PartialEntities} otherwise. A non-literal `boolean` resolves to {@link PartialEntities} because every whole entity is assignable to the partial type. When `O` is a union of option types, distributes over each member.
   */
  export type With<P, O extends RunOptions> =
    // `O extends O` distributes over a union of option types.
    O extends O
      ? "unsafePartialEntities" extends keyof O
        ? [O["unsafePartialEntities"]] extends [false | undefined]
          ? Of<P>
          : PartialEntities<Program.Program.Type<P>>
        : Of<P>
      : never;
}

/**
 * What a run asks of the endpoint besides the evaluation of its program.
 *
 * @category Models
 * @since 0.1.0
 */
export interface RunOptions {
  /**
   * Whether the endpoint answers an entity with only the fields the evaluation of the program fetched. It is `false` by default, and the endpoint then answers an entity with every field.
   *
   * A program that returns entities to count them, or to test that one exists, reads none of their fields. With `unsafePartialEntities` the database then selects no field for it. The output of the run is an {@link Output.PartialEntities}, whose type has every field of an entity optional.
   *
   * The program also computes with the entities as it fetched them. A comparison of two entities compares the fields the evaluation fetched, and two different entities that a filter decided in the database compare equal, because neither has a field.
   */
  readonly unsafePartialEntities?: boolean | undefined;
}

export declare namespace RunOptions {
  /** The options of a run that answers every entity whole, which are also those of a run without options. */
  export interface Whole {
    readonly unsafePartialEntities?: false | undefined;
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

/**
 * Builds the value of a {@link Client} around a given `HttpClient`.
 *
 * The value keeps what the `HttpClient` adds to a request: an error other than `HttpClientError`, and every service it requires. For the `HttpClient` of the context both are `never`, which is the value a {@link Client} holds. {@link runWith} runs a program through a value that keeps either.
 *
 * @category Constructors
 * @since 0.1.0
 */
export const makeWith = <E, R>({
  httpClient,
  baseUrl = "",
}: MakeWithOptions<E, R>): Client.Shape<
  Exclude<E, HttpClientError.HttpClientError>,
  R
> => {
  const scoped = HttpClient.withScope(httpClient);

  return {
    [Send]: (text, options) =>
      pipe(
        internal.request(text, options),
        HttpClientRequest.prependUrl(baseUrl),
        (request) => scoped.execute(request),
        Effect.updateService(Headers.CurrentRedactedNames, (names) => [
          ...names,
          ...redactedHeaders,
        ]),
        Effect.mapError((cause) => ClientError.ClientError.fromRequest(cause)),
        Effect.flatMap((response) =>
          Effect.mapError(internal.decode(response), (cause) =>
            ClientError.ClientError.fromResponse(response, cause),
          ),
        ),
        Effect.scoped,
      ),
  };
};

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
  HttpClient.HttpClient.useSync((httpClient) =>
    makeWith({
      httpClient: options?.transformClient?.(httpClient) ?? httpClient,
      baseUrl: options?.baseUrl,
    }),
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

/**
 * Runs a program through a given {@link Client.Shape}, such as one {@link makeWith} builds.
 *
 * It behaves as {@link run} does. The Effect also fails with the errors of the value's `HttpClient` and requires what that `HttpClient` requires.
 *
 * @category Running
 * @since 0.1.0
 */
export const runWith =
  <E, R>(client: Client.Shape<E, R>) =>
  <
    P extends Program.Program.Any,
    const V extends Program.Value.Inputs<Program.Program.Inputs<P>>,
    const O extends RunOptions = RunOptions.Whole,
  >(
    program: P,
    values: V & Program.Value.Inputs.Exact<Program.Program.Inputs<P>, V>,
    options?: O,
  ): Effect.Effect<Output.With<P, O>, ClientError.ClientError | E, R> =>
    pipe(
      Result.all({
        query: Program.compile(program),
        inputs: Result.map(
          Program.Value.inputs<P, V>(program, values),
          Inputs.compile,
        ),
      }),
      Result.mapError((cause) => ClientError.ClientError.construction(cause)),
      Effect.fromResult,
      Effect.flatMap((text) =>
        client[Send](text, {
          partialEntities: options?.unsafePartialEntities === true,
        }),
      ),
      // SAFETY: the Graph API evaluates a program only after it has checked its type, so the value it answers has the type of `program`. It leaves a field out of an entity only for a run that asks for partial entities, which is the run `Output.With` gives the type with optional fields.
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the value arrives without its type, which only the program carries, and TypeScript cannot compare a value with the type of a program it does not know yet
      Effect.map((output): Output.With<P, O> => output as never),
    );

/**
 * Runs a program on the Graph API of the {@link Client} in the context, with the values of its inputs.
 *
 * `run` writes the program and the values as J-Expr text, with {@link Program.compile | `Program.compile`} and {@link Program.Value.inputs | `Program.Value.inputs`}, and sends both in one request. The Effect succeeds with the {@link Output} when the program ran, and fails with a {@link ClientError.ClientError} whose reason tells a program that did not construct from one the endpoint refused, one that failed with {@link Diagnostic.Diagnostic | diagnostics}, and an exchange that failed. It sends nothing for a program or a value that did not construct.
 *
 * The value of the output has the JavaScript type {@link Value.Value} gives the type of the program. A HashQL integer has 128 bits. `run` reads one past 2^53 exactly where `JSON.parse` passes the source text of a number to its reviver (Node.js 21, Chrome 114, Firefox 135, Safari 18.4). In an older engine a run whose value holds such an integer fails with the `Http` reason.
 *
 * @example <caption>Run a program and read its value.</caption>
 * ```ts
 * import { Client, Program } from "@local/hashql";
 * import { Effect, Layer } from "effect";
 * import { FetchHttpClient } from "effect/http";
 *
 * const { Expression } = Program;
 * const pair = Program.program(
 *   Expression.Structural.tuple([
 *     Expression.input("count", BigInt),
 *     Expression.input("ratio", Number, 0.5),
 *   ]),
 * );
 *
 * const value = Client.run(pair, { count: 21n }).pipe(
 *   Effect.map((output) => output.value),
 *   Effect.provide(
 *     Client.layer({ baseUrl: "http://localhost:4000" }).pipe(
 *       Layer.provide(FetchHttpClient.layer),
 *     ),
 *   ),
 * );
 * ```
 *
 * @category Running
 * @since 0.1.0
 */
// oxlint-disable-next-line effecttsgo/missing-pipeable-signature -- runs one program
export const run = <
  P extends Program.Program.Any,
  const V extends Program.Value.Inputs<Program.Program.Inputs<P>>,
  const O extends RunOptions = RunOptions.Whole,
>(
  program: P,
  values: V & Program.Value.Inputs.Exact<Program.Program.Inputs<P>, V>,
  options?: O,
): Effect.Effect<Output.With<P, O>, ClientError.ClientError, Client> =>
  Client.use((client) => runWith(client)<P, V, O>(program, values, options));

/**
 * Where {@link runPromise} sends its request, and what stops it.
 *
 * @category Models
 * @since 0.1.0
 */
export interface RunPromiseOptions extends RunOptions {
  /** The address of the Graph API. `runPromise` appends the path of the endpoint to it. Without it the request URL is that path alone, which resolves against the page in a browser and fails the run elsewhere. */
  readonly baseUrl?: string | undefined;
  /** Stops the run when it aborts. The promise then rejects with the reason of the signal. */
  readonly signal?: AbortSignal | undefined;
  /** What `fetch` receives with the request besides its method and body, such as `credentials`. `fetch` sends its `headers` with those of the request, which is where the credentials of the caller go outside a browser. */
  readonly requestInit?: RequestInit | undefined;
}

/**
 * Runs a program as {@link run} does, through `fetch`, for a caller that does not use Effect.
 *
 * The promise resolves with the {@link Output} and rejects with the {@link ClientError.ClientError} that `run` fails with. When `signal` aborts, the request stops and the promise rejects with the reason of the signal.
 *
 * @example <caption>Run a program with a session token and a timeout.</caption>
 * ```ts
 * import { Client, Program } from "@local/hashql";
 *
 * const greeting = Program.program(Program.Expression.literal("hello"));
 *
 * const output = await Client.runPromise(greeting, {}, {
 *   baseUrl: "http://localhost:4000",
 *   signal: AbortSignal.timeout(5000),
 *   requestInit: { headers: { "X-Session-Token": "..." } },
 * });
 * ```
 *
 * @category Running
 * @since 0.1.0
 */
// oxlint-disable-next-line effecttsgo/missing-pipeable-signature -- runs one program
export const runPromise = <
  P extends Program.Program.Any,
  const V extends Program.Value.Inputs<Program.Program.Inputs<P>>,
  const O extends RunPromiseOptions = RunPromiseOptions & RunOptions.Whole,
>(
  program: P,
  values: V & Program.Value.Inputs.Exact<Program.Program.Inputs<P>, V>,
  options?: O,
): Promise<Output.With<P, O>> => {
  const {
    baseUrl,
    signal,
    requestInit = {},
  }: RunPromiseOptions = options ?? {};

  // `Effect.runPromise` starts the run before it reads the signal, so a signal that has aborted would still reach `fetch`.
  if (signal?.aborted === true) {
    // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- the reason of a signal is any value its caller chose
    return Promise.reject(signal.reason);
  }

  return pipe(
    run<P, V, O>(program, values, options),
    // oxlint-disable-next-line effecttsgo/strict-effect-provide -- a caller without Effect enters it here
    Effect.provide(
      Layer.merge(
        Layer.provide(layer({ baseUrl }), FetchHttpClient.layer),
        Layer.succeed(FetchHttpClient.RequestInit, {
          ...requestInit,
          redirect: requestInit.redirect ?? "error",
        }),
      ),
    ),
    // `Effect.runPromise` rejects an interrupted run with an error of its own. The defect makes that the reason of the signal, which is what `fetch` rejects with.
    Effect.onInterrupt(() => Effect.die(signal?.reason)),
    (effect) => Effect.runPromise(effect, { signal }),
  );
};
