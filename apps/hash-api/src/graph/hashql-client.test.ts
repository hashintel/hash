import { Result } from "effect";
import { afterEach, describe, expect, expectTypeOf, test, vi } from "vitest";

import { Client, Program, Value } from "@local/hashql";
import * as Draft from "@local/hashql/Draft";

import {
  hasMatchingUserKratosSession,
  extractKratosSessionCredentials,
  runHashqlProgram,
} from "./hashql-client";

import type { KratosSessionCredentials } from "./hashql-client";
import type { User } from "./knowledge/system-types/user";
import type { ActorEntityUuid, UserId } from "@blockprotocol/type-system";
import type { Logger } from "@local/hash-backend-utils/logger";
import type { Diagnostic, Type } from "@local/hashql";
import type { Session } from "@ory/kratos-client";

const actorId = "11111111-1111-4111-8111-111111111111" as UserId;
const otherActorId = "22222222-2222-4222-8222-222222222222" as ActorEntityUuid;

const stubSession = { id: "session-1" } as Session;
const stubUser = { accountId: actorId } as User;

const makeRequest = (
  headers: Readonly<Record<string, string | undefined>>,
  options: { session?: Session; user?: User } = {},
) => ({
  header: (name: string) => headers[name.toLowerCase()],
  session: options.session,
  user: options.user,
});

describe("extractKratosSessionCredentials", () => {
  test("unauthenticated request", () => {
    const req = makeRequest({ cookie: "ory_kratos_session=token" });

    expect(extractKratosSessionCredentials(req)).toBeUndefined();
  });

  test("user without kratos session", () => {
    const req = makeRequest(
      { authorization: "Bearer oauth2-access-token" },
      { user: stubUser },
    );

    expect(extractKratosSessionCredentials(req)).toBeUndefined();
  });

  test("bearer session token header", () => {
    const req = makeRequest(
      { authorization: "Bearer secret-token" },
      { session: stubSession, user: stubUser },
    );

    expect(extractKratosSessionCredentials(req)).toEqual({
      actorId,
      headers: { "X-Session-Token": "secret-token" },
    });
  });

  test("bearer token precedence over cookie", () => {
    const req = makeRequest(
      {
        authorization: "Bearer secret-token",
        cookie: "ory_kratos_session=cookie-value",
      },
      { session: stubSession, user: stubUser },
    );

    expect(extractKratosSessionCredentials(req)).toEqual({
      actorId,
      headers: { "X-Session-Token": "secret-token" },
    });
  });

  test("unverified x-session-token ignored", () => {
    const withoutCookie = makeRequest(
      { "x-session-token": "spoofed-token" },
      { session: stubSession, user: stubUser },
    );
    expect(extractKratosSessionCredentials(withoutCookie)).toBeUndefined();

    const cookie = "ory_kratos_session=cookie-value";
    const withCookie = makeRequest(
      { "x-session-token": "spoofed-token", cookie },
      { session: stubSession, user: stubUser },
    );
    expect(extractKratosSessionCredentials(withCookie)).toEqual({
      actorId,
      headers: { cookie },
    });
  });

  test("session cookie header", () => {
    const cookie = "theme=dark; ory_kratos_session=cookie-value";
    const req = makeRequest(
      { cookie },
      { session: stubSession, user: stubUser },
    );

    expect(extractKratosSessionCredentials(req)).toEqual({
      actorId,
      headers: { cookie },
    });
  });

  test("empty kratos session cookie", () => {
    const emptyCookie = makeRequest(
      { cookie: "ory_kratos_session=" },
      { session: stubSession, user: stubUser },
    );
    expect(extractKratosSessionCredentials(emptyCookie)).toBeUndefined();

    const whitespaceCookie = makeRequest(
      { cookie: "theme=dark; ory_kratos_session=   ; other=1" },
      { session: stubSession, user: stubUser },
    );
    expect(extractKratosSessionCredentials(whitespaceCookie)).toBeUndefined();
  });

  test("unrelated cookie without kratos session", () => {
    const req = makeRequest(
      { cookie: "my_ory_kratos_session=fake; theme=dark" },
      { session: stubSession, user: stubUser },
    );

    expect(extractKratosSessionCredentials(req)).toBeUndefined();
  });

  test("blank bearer token with cookie", () => {
    const cookie = "ory_kratos_session=cookie-value";
    const req = makeRequest(
      { authorization: "Bearer    ", cookie },
      { session: stubSession, user: stubUser },
    );

    expect(extractKratosSessionCredentials(req)).toEqual({
      actorId,
      headers: { cookie },
    });
  });
});

describe("hasMatchingUserKratosSession", () => {
  const kratosSession: KratosSessionCredentials = {
    actorId,
    headers: { "X-Session-Token": "secret-token" },
  };

  test("matching actor id", () => {
    expect(hasMatchingUserKratosSession({ kratosSession }, { actorId })).toBe(
      true,
    );
  });

  test("missing kratos session", () => {
    expect(hasMatchingUserKratosSession({}, { actorId })).toBe(false);
  });

  test("mismatched actor id", () => {
    expect(
      hasMatchingUserKratosSession(
        { kratosSession },
        { actorId: otherActorId },
      ),
    ).toBe(false);
  });
});

describe("runHashqlProgram", () => {
  const originalHost = process.env.HASH_GRAPH_HTTP_HOST;
  const originalPort = process.env.HASH_GRAPH_HTTP_PORT;

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalHost === undefined) {
      delete process.env.HASH_GRAPH_HTTP_HOST;
    } else {
      process.env.HASH_GRAPH_HTTP_HOST = originalHost;
    }
    if (originalPort === undefined) {
      delete process.env.HASH_GRAPH_HTTP_PORT;
    } else {
      process.env.HASH_GRAPH_HTTP_PORT = originalPort;
    }
  });

  const echoProgram = Draft.program(
    { label: String },
    (_, { label }) => label,
  ).pipe(Result.getOrThrow, Program.program);

  const entitiesProgram = Program.program(
    Program.Expression.fromJExpr<
      Type.List<Program.Query.Entity>,
      Program.Inputs.Empty
    >("entities"),
  );

  test("program execution with headers, redirect mode, and advisories", async () => {
    process.env.HASH_GRAPH_HTTP_HOST = "127.0.0.1";
    process.env.HASH_GRAPH_HTTP_PORT = "4000";

    const warn = vi.fn();
    const logger = { warn } as unknown as Logger;
    const controller = new AbortController();
    const advisory = {
      message: "deprecation warning",
    } as unknown as Diagnostic.Advisory;

    const runPromiseSpy = vi.spyOn(Client, "runPromise").mockResolvedValue({
      value: "hello",
      advisories: [advisory],
    });

    const kratosSession: KratosSessionCredentials = {
      actorId,
      headers: { "X-Session-Token": "secret-token" },
    };

    const output = await runHashqlProgram(
      { kratosSession, logger },
      echoProgram,
      { label: "hello" },
      { signal: controller.signal },
    );

    expectTypeOf(output.value).toEqualTypeOf<string>();
    expect(output.value).toBe("hello");
    expect(runPromiseSpy).toHaveBeenCalledWith(
      echoProgram,
      { label: "hello" },
      {
        baseUrl: "http://127.0.0.1:4000",
        signal: controller.signal,
        requestInit: {
          headers: { "X-Session-Token": "secret-token" },
          redirect: "error",
        },
      },
    );
    expect(warn).toHaveBeenCalledWith("HashQL query returned advisories", {
      actorId,
      advisories: [advisory],
    });

    const rejectInvalidInput = () =>
      runHashqlProgram({ kratosSession, logger }, echoProgram, {
        // @ts-expect-error label expects a string input
        label: 123,
      });
    expect(rejectInvalidInput).toBeTypeOf("function");
  });

  test("partial entities option", async () => {
    process.env.HASH_GRAPH_HTTP_HOST = "127.0.0.1";
    process.env.HASH_GRAPH_HTTP_PORT = "4000";

    const runPromiseSpy = vi.spyOn(Client, "runPromise").mockResolvedValue({
      value: new Value.List([]),
      advisories: [],
    });
    const context = {
      kratosSession: {
        actorId,
        headers: { "X-Session-Token": "secret-token" },
      },
      logger: undefined,
    };

    const partial = await runHashqlProgram(
      context,
      entitiesProgram,
      {},
      { unsafePartialEntities: true },
    );
    const whole = await runHashqlProgram(context, entitiesProgram, {});

    expect(runPromiseSpy.mock.calls.map(([, , options]) => options)).toEqual([
      expect.objectContaining({ unsafePartialEntities: true }),
      expect.not.objectContaining({ unsafePartialEntities: true }),
    ]);
    expectTypeOf(partial).toEqualTypeOf<
      Client.Output.PartialEntities<
        Program.Program.Type<typeof entitiesProgram>
      >
    >();
    expectTypeOf(whole).toEqualTypeOf<
      Client.Output.Of<typeof entitiesProgram>
    >();
    expectTypeOf(whole).not.toEqualTypeOf(partial);
  });

  test("silent logger without advisories", async () => {
    process.env.HASH_GRAPH_HTTP_HOST = "127.0.0.1";
    process.env.HASH_GRAPH_HTTP_PORT = "4000";

    const warn = vi.fn();
    const logger = { warn } as unknown as Logger;
    vi.spyOn(Client, "runPromise").mockResolvedValue({
      value: "clean",
      advisories: [],
    });

    const output = await runHashqlProgram(
      {
        kratosSession: {
          actorId,
          headers: { cookie: "ory_kratos_session=abc" },
        },
        logger,
      },
      echoProgram,
      { label: "clean" },
    );

    expect(output.value).toBe("clean");
    expect(warn).not.toHaveBeenCalled();
  });
});
