/**
 * The failure of running a HashQL program through a {@link @local/hashql#Client.Client | `Client`}.
 *
 * Every way a run fails is one {@link ClientError}, and its {@link Reason} says where the run stopped.
 *
 * @stability experimental
 * @since 0.1.0
 * @module
 */
import { Array, Option, Predicate, Result, Schema } from "effect";
import { HttpClientError } from "effect/http";

import * as Diagnostic from "./Diagnostic.js";
import * as ProgramError from "./Program/ProgramError.js";

import type * as internal from "./internal/hashql-client.js";
import type { HttpClientResponse } from "effect/http";

/**
 * Where a run stopped, selected by `_tag`.
 *
 * @category Reasons
 * @since 0.1.0
 */
export const Reason = Schema.TaggedUnion({
  /** The program or one of its input values did not construct, so the run sent no request. */
  Construction: { cause: ProgramError.Construction },
  /** The request did not reach the endpoint, or the response is one the endpoint does not document: its status, its media type or its body. */
  Http: { cause: Schema.declare(HttpClientError.isHttpClientError) },
  /** The endpoint refused the request before it ran the program, such as for missing credentials, or failed without a diagnostic. The fields are those of its problem details. */
  Rejected: {
    status: Schema.Int,
    title: Schema.String,
    detail: Schema.optional(Schema.String),
  },
  /** The program failed to compile or to evaluate. The first {@link Diagnostic.Diagnostic | diagnostic} is the one that failed it. */
  Diagnostics: { diagnostics: Schema.Array(Diagnostic.Diagnostic) },
});

const decodeDiagnostics = Schema.decodeUnknownResult(
  Schema.Array(Diagnostic.Diagnostic),
);

/**
 * The failure of {@link @local/hashql#Client.run | `Client.run`} and of every other way to run a program.
 *
 * Inspect `reason._tag` for handling and {@link message} for display.
 *
 * @example <caption>Tell the reasons of a failed run apart.</caption>
 * ```ts
 * import { Client, ClientError, Program } from "@local/hashql";
 * import { Effect } from "effect";
 *
 * const greeting = Program.program(Program.Expression.literal("hello"));
 *
 * const summary = Client.run(greeting, {}).pipe(
 *   Effect.map(({ value }) => `value: ${JSON.stringify(value)}`),
 *   Effect.catch(({ reason }) =>
 *     Effect.succeed(
 *       ClientError.Reason.match(reason, {
 *         Construction: ({ cause }) => `not sent: ${cause.message}`,
 *         Http: ({ cause }) => `no answer: ${cause.message}`,
 *         Rejected: ({ status, title }) => `refused: ${status} ${title}`,
 *         Diagnostics: ({ diagnostics }) =>
 *           `failed: ${diagnostics.map(({ category }) => category).join(", ")}`,
 *       }),
 *     ),
 *   ),
 * );
 * ```
 *
 * @category Errors
 * @since 0.1.0
 */
// oxlint-disable-next-line unicorn/throw-new-error -- false positive
export class ClientError extends Schema.TaggedError<ClientError>()(
  "ClientError",
  { reason: Reason },
) {
  /** Retains the construction failure of a program or an input value that the run did not send. */
  static construction(cause: ProgramError.Construction): ClientError {
    return ClientError.make({
      reason: Reason.make({ _tag: "Construction", cause }),
    });
  }

  /** Retains the failure of the exchange with the endpoint. */
  static http(cause: HttpClientError.HttpClientError): ClientError {
    return ClientError.make({ reason: Reason.make({ _tag: "Http", cause }) });
  }

  /** Reports a response the endpoint does not document as an `HttpClientError` with the `DecodeError` reason, which retains the response and what failed to decode it. A run closes the body of the response when it fails, so the error still reads its status and its headers and no longer its body. */
  static undocumented(
    response: HttpClientResponse.HttpClientResponse,
    cause: Schema.SchemaError | string,
  ): ClientError {
    return ClientError.http(
      new HttpClientError.HttpClientError({
        reason: new HttpClientError.DecodeError({
          request: response.request,
          response,
          cause,
        }),
      }),
    );
  }

  /** Retains the status, title and detail of the problem details the endpoint refused a request with. */
  static rejected(problem: {
    readonly status: number;
    readonly title: string;
    readonly detail?: string | undefined;
  }): ClientError {
    return ClientError.make({
      reason: Reason.make({
        _tag: "Rejected",
        status: problem.status,
        title: problem.title,
        detail: problem.detail,
      }),
    });
  }

  /** Retains the diagnostics that failed a program. */
  static diagnostics(
    diagnostics: readonly Diagnostic.Diagnostic[],
  ): ClientError {
    return ClientError.make({
      reason: Reason.make({ _tag: "Diagnostics", diagnostics }),
    });
  }

  /**
   * Converts what an `HttpClient` failed a request with.
   *
   * An `HttpClientError` becomes the `Http` reason. Every other error is one the `HttpClient` adds, and passes through unchanged.
   */
  static fromRequest<E>(
    cause: E,
  ): ClientError | Exclude<E, HttpClientError.HttpClientError> {
    if (HttpClientError.isHttpClientError(cause)) {
      return ClientError.http(cause);
    }

    // SAFETY: the guard above has returned for every `HttpClientError` in `E`.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- TypeScript does not narrow a type parameter by a guard that failed
    return cause as Exclude<E, HttpClientError.HttpClientError>;
  }

  /**
   * Converts what decoding `response` failed with.
   *
   * Problem details with `diagnostics` become the `Diagnostics` reason and any other problem details the `Rejected` reason. A response the endpoint does not document becomes the `Http` reason, as {@link undocumented} builds it.
   */
  static fromResponse(
    response: HttpClientResponse.HttpClientResponse,
    cause: internal.DecodeFailure,
  ): ClientError {
    if (HttpClientError.isHttpClientError(cause)) {
      return ClientError.http(cause);
    }

    // The endpoint answers a failed program as a page only to a request with the `Interactive` header, which a run never sets.
    if (Schema.isSchemaError(cause) || typeof cause === "string") {
      return ClientError.undocumented(response, cause);
    }

    if (!Predicate.hasProperty(cause, "diagnostics")) {
      return ClientError.rejected(cause);
    }

    // Problem details admit members the document does not name, so the generated union decodes `diagnostics` as any JSON under its first alternative.
    return Result.match(decodeDiagnostics(cause.diagnostics), {
      onFailure: (issue) => ClientError.undocumented(response, issue),
      onSuccess: (diagnostics) => ClientError.diagnostics(diagnostics),
    });
  }

  /** The underlying failure retained by the reason, if it has one. */
  override get cause():
    | ProgramError.Construction
    | HttpClientError.HttpClientError
    | undefined {
    return "cause" in this.reason ? this.reason.cause : undefined;
  }

  /** Human-readable rendering of the reason. Use the reason's tag rather than this wording for programmatic handling. */
  override get message(): string {
    return Reason.match(this.reason, {
      Construction: ({ cause }) => cause.message,
      Http: ({ cause }) => cause.message,
      Rejected: ({ status, title, detail }) =>
        detail === undefined
          ? `The HashQL endpoint answered ${status} ${title}`
          : `The HashQL endpoint answered ${status} ${title}: ${detail}`,
      Diagnostics: ({ diagnostics }) =>
        Option.match(Array.head(diagnostics), {
          onNone: () => "The program failed",
          onSome: ({ title, category }) =>
            `The program failed: ${title ?? category}`,
        }),
    });
  }
}
