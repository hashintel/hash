/**
 * Kratos session credential extraction and HashQL execution for signed-in API requests.
 *
 * `hash-graph server` authenticates `POST /_api/hashql` from Kratos session credentials
 * (`X-Session-Token` or the `ory_kratos_session` cookie). `createAuthMiddleware` validates those
 * credentials exclusively from `Authorization: Bearer <token>` and `Cookie`, setting `req.session`
 * only when Kratos `toSession` succeeds. Internal non-session machine actors (such as
 * `systemAccountId`) and unauthenticated `publicUserAccountId` requests on `GET /file/*splat` carry
 * no matching user Kratos session and use the `GraphApi` fallback instead.
 *
 * @module
 */
import { Client } from "@local/hashql";

import { graphHttpTarget } from "../hashql-proxy";

import type { ImpureGraphContext } from "./context-types";
import type { ActorEntityUuid } from "@blockprotocol/type-system";
import type { AuthenticationContext } from "@local/hash-graph-sdk/authentication-context";
import type { Program } from "@local/hashql";
import type { Request } from "express";

export type KratosSessionCredentials = {
  readonly actorId: ActorEntityUuid;
  readonly headers: Readonly<Record<string, string>>;
};

export type KratosSessionRequest = Pick<Request, "session" | "user"> & {
  readonly header: (name: "authorization" | "cookie") => string | undefined;
};

const bearerHeaderPrefix = "Bearer ";
const kratosSessionCookiePrefix = "ory_kratos_session=";

const hasKratosSessionCookie = (cookieHeader: string): boolean =>
  cookieHeader.split(";").some((cookiePair) => {
    const trimmedPair = cookiePair.trim();
    if (!trimmedPair.startsWith(kratosSessionCookiePrefix)) {
      return false;
    }

    return trimmedPair.slice(kratosSessionCookiePrefix.length).trim() !== "";
  });

/**
 * Extracts forwarded Kratos session headers for an authenticated user request.
 *
 * Returns `undefined` whenever the request lacks a validated Kratos session or carries neither a
 * non-empty `Authorization: Bearer <token>` header nor a non-empty `ory_kratos_session` cookie.
 */
export const extractKratosSessionCredentials = (
  req: KratosSessionRequest,
): KratosSessionCredentials | undefined => {
  if (req.session === undefined || req.user === undefined) {
    return undefined;
  }

  const authHeader = req.header("authorization");
  if (
    typeof authHeader === "string" &&
    authHeader.startsWith(bearerHeaderPrefix)
  ) {
    const sessionToken = authHeader.slice(bearerHeaderPrefix.length).trim();
    if (sessionToken !== "") {
      return {
        actorId: req.user.accountId,
        headers: { "X-Session-Token": sessionToken },
      };
    }
  }

  const cookieHeader = req.header("cookie");
  if (
    typeof cookieHeader === "string" &&
    hasKratosSessionCookie(cookieHeader)
  ) {
    return {
      actorId: req.user.accountId,
      headers: { cookie: cookieHeader },
    };
  }

  return undefined;
};

/**
 * Checks whether `context` carries a verified user Kratos session matching
 * `authentication.actorId`.
 *
 * Narrows `context.kratosSession` to be defined when `true`. Returns `false` for internal
 * non-session machine actors (such as `systemAccountId`, where `authentication.actorId` differs
 * from or lacks a user session) and unauthenticated `publicUserAccountId` requests on
 * `GET /file/*splat`.
 */
export const hasMatchingUserKratosSession = (
  context: Pick<ImpureGraphContext, "kratosSession">,
  authentication: AuthenticationContext,
): context is Pick<ImpureGraphContext, "kratosSession"> & {
  kratosSession: KratosSessionCredentials;
} =>
  context.kratosSession !== undefined &&
  context.kratosSession.actorId === authentication.actorId;

/** What {@link runHashqlProgram} takes besides the program and its inputs. */
export type RunHashqlProgramOptions = Client.RunOptions & {
  readonly signal?: AbortSignal | undefined;
};

/**
 * Executes a HashQL program against `hash-graph server` using the caller's Kratos session.
 *
 * Disallows HTTP redirects (`redirect: "error"`), preserves the exact input requirements and output
 * value type of `program`, and logs any returned advisories through `context.logger`.
 *
 * With `options.unsafePartialEntities`, the Graph answers each entity with only the fields the program's
 * evaluation fetched, and the output type has every field of an entity optional. A caller that only
 * counts the entities, or tests that one exists, sets it.
 */
export const runHashqlProgram = async <
  P extends Program.Program.Any,
  const V extends Program.Value.Inputs<Program.Program.Inputs<P>>,
  const O extends RunHashqlProgramOptions = Client.RunOptions.Whole,
>(
  context: Pick<ImpureGraphContext, "logger"> & {
    kratosSession: KratosSessionCredentials;
  },
  program: P,
  values: V & Program.Value.Inputs.Exact<Program.Program.Inputs<P>, V>,
  options?: O,
): Promise<Client.Output.With<P, O>> => {
  // `runPromise` takes the type of its output from the options it receives, which are `options`
  // with the address and the credentials added. TypeScript does not see that both leave
  // `unsafePartialEntities` as the caller gave it.
  const output = (await Client.runPromise<P, V, Client.RunPromiseOptions>(
    program,
    values,
    {
      baseUrl: graphHttpTarget(),
      signal: options?.signal,
      unsafePartialEntities: options?.unsafePartialEntities,
      requestInit: {
        headers: context.kratosSession.headers,
        redirect: "error",
      },
    },
  )) as Client.Output.With<P, O>;

  if (output.advisories.length > 0) {
    context.logger?.warn("HashQL query returned advisories", {
      actorId: context.kratosSession.actorId,
      advisories: output.advisories,
    });
  }

  return output;
};
