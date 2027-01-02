import { createHash, randomBytes } from "node:crypto";

import { jwtDecrypt } from "jose";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  issueSiteIdentity,
  prepareSiteVerification,
} from "./issue-site-identity";

const key = randomBytes(32);
const visitor = `v1.c2lnbmVk.${"a".repeat(43)}`;
const origin = "https://app.hash.ai";
const email = "test@example.invalid";
const session = () => ({
  id: "session",
  active: true,
  expires_at: new Date(Date.now() + 120000).toISOString(),
  identity: {
    id: "identity",
    state: "active",
    traits: { emails: [email.toUpperCase(), "other@example.invalid"] },
    verifiable_addresses: [
      {
        via: "email",
        value: email,
        verified: true,
        verified_at: new Date().toISOString(),
      },
    ],
  },
});

const input = () => ({
  method: "POST",
  originalUrl: "/auth/self-service/login?flow=unused",
  headers: {
    origin,
    cookie: `_ha=${visitor}; unrelated=private; ory_kratos_session=old`,
  },
  setCookies: ["other=unrelated", "ory_kratos_session=fresh; HttpOnly"],
  body: Buffer.from(
    JSON.stringify({ session: { id: "session" }, continue_with: [] }),
  ),
  status: 200,
  readSession: vi.fn(async () => session()),
});
const flowId = "b9791904-f868-44e1-b558-27a731d1dd52";
const csrfCookie = `csrf_token_${"c".repeat(64)}=token`;
const verification = () => ({
  ...input(),
  originalUrl: `/auth/self-service/verification?flow=${flowId}`,
  verification: { flowId, sessionId: "session", identityId: "identity", email },
  setCookies: [],
  body: Buffer.from(
    JSON.stringify({ id: flowId, state: "passed_challenge", type: "browser" }),
  ),
});

const pending = () => {
  const request = verification();
  const before = session();
  for (const address of before.identity.verifiable_addresses) {
    address.verified = false;
  }
  return {
    originalUrl: request.originalUrl,
    method: request.method,
    headers: {
      ...request.headers,
      cookie: `${request.headers.cookie}; ${csrfCookie}`,
    },
    body: { method: "code", code: "synthetic" },
    readFlow: vi.fn(async () => ({
      id: flowId,
      type: "browser",
      state: "sent_email",
      ui: {
        nodes: [
          {
            group: "code",
            attributes: {
              name: "email",
              type: "submit",
              value: email.toUpperCase(),
            },
          },
        ],
      },
    })),
    readSession: vi.fn(async () => before),
  };
};

beforeEach(() => {
  vi.stubEnv("SITE_IDENTITY_HANDOFF_ENABLED", "true");
  vi.stubEnv("SITE_IDENTITY_HANDOFF_KEY", key.toString("hex"));
  vi.stubEnv("FRONTEND_URL", origin);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it.each([
  { event: "login", make: input, expected: "fresh" },
  { event: "email-confirmation", make: verification, expected: "old" },
])(
  "binds a $event proof to this visitor and verified primary email",
  async ({ event, make, expected }) => {
    const request = make();
    const proof = await issueSiteIdentity(request);
    expect(request.readSession).toHaveBeenCalledExactlyOnceWith(
      `ory_kratos_session=${expected}`,
    );
    const { payload, protectedHeader } = await jwtDecrypt(proof ?? "", key, {
      issuer: origin,
      audience: "https://hash.ai/api/a/identity",
    });
    expect(protectedHeader).toEqual({
      typ: "site-identity+jwt",
      alg: "dir",
      enc: "A256GCM",
    });
    expect(payload).toEqual({
      iss: origin,
      aud: "https://hash.ai/api/a/identity",
      jti: expect.any(String),
      email,
      event,
      visitor: createHash("sha256").update(visitor).digest("base64url"),
      iat: expect.any(Number),
      exp: Number(payload.iat) + 60,
    });
    expect(proof).not.toContain(email);
    expect(proof).not.toContain(visitor);
  },
);

it("limits a proof to the remaining session lifetime", async () => {
  const request = input();
  const short = session();
  short.expires_at = new Date(Date.now() + 15000).toISOString();
  request.readSession.mockResolvedValue(short);
  const proof = await issueSiteIdentity(request);
  const { payload } = await jwtDecrypt(proof ?? "", key);
  expect(payload.exp).toBe(Math.floor(Date.parse(short.expires_at) / 1000));
});

it("skips disabled instances, untrusted requests and incomplete flows without reading a session", async () => {
  const request = input();
  const { headers } = request;
  for (const change of [
    { method: "GET" },
    { status: 400 },
    { status: 302 },
    { originalUrl: "/auth/sessions/whoami" },
    { headers: { ...headers, origin: "https://other.invalid" } },
    { headers: { ...headers, "sec-gpc": "1" } },
    { headers: { ...headers, "sec-gpc": "1, 0" } },
    { headers: { ...headers, cookie: "_ha=anonymous" } },
    { headers: { ...headers, cookie: `${headers.cookie}; _ha=${visitor}` } },
    { body: Buffer.from("invalid") },
    {
      body: Buffer.from(
        JSON.stringify({ session: { id: "session" }, session_token: "native" }),
      ),
    },
    {
      body: Buffer.from(
        JSON.stringify({
          session: { id: "session" },
          continue_with: [{ action: "redirect_browser_to" }],
        }),
      ),
    },
    {
      originalUrl: verification().originalUrl,
      body: Buffer.from('{"state":"sent_email","type":"browser"}'),
    },
    {
      originalUrl: verification().originalUrl,
      body: Buffer.from('{"state":"passed_challenge","type":"api"}'),
    },
  ]) {
    expect(await issueSiteIdentity({ ...request, ...change })).toBeUndefined();
  }
  vi.stubEnv("SITE_IDENTITY_HANDOFF_ENABLED", undefined);
  expect(await issueSiteIdentity(request)).toBeUndefined();
  vi.stubEnv("SITE_IDENTITY_HANDOFF_ENABLED", "true");
  vi.stubEnv("FRONTEND_URL", "https://stage.hash.ai");
  expect(await issueSiteIdentity(request)).toBeUndefined();
  vi.stubEnv("FRONTEND_URL", origin);
  vi.stubEnv("SITE_IDENTITY_HANDOFF_KEY", "invalid");
  expect(await issueSiteIdentity(request)).toBeUndefined();
  expect(request.readSession).not.toHaveBeenCalled();
});

it("requires a matching active session and the verified primary address", async () => {
  const request = input();
  const { identity } = session();
  for (const change of [
    { id: "different" },
    { active: false },
    { expires_at: "invalid" },
    { expires_at: new Date(0).toISOString() },
    { identity: { ...identity, state: "inactive" } },
    { identity: { ...identity, verifiable_addresses: [] } },
    {
      identity: {
        ...identity,
        traits: { emails: ["other@example.invalid", email] },
      },
    },
  ]) {
    request.readSession.mockResolvedValue({ ...session(), ...change });
    expect(await issueSiteIdentity(request)).toBeUndefined();
  }
  request.readSession.mockRejectedValue(
    new Error("Session requires another factor"),
  );
  expect(await issueSiteIdentity(request)).toBeUndefined();
  const verificationRequest = verification();
  const stale = session();
  for (const address of stale.identity.verifiable_addresses) {
    address.verified_at = new Date(0).toISOString();
  }
  verificationRequest.readSession.mockResolvedValue(stale);
  expect(await issueSiteIdentity(verificationRequest)).toBeUndefined();
});

it("checks Kratos's pending target before the same session verifies its primary email", async () => {
  const request = pending();
  const target = await prepareSiteVerification(request);
  expect(target).toEqual(verification().verification);
  expect(request.readFlow).toHaveBeenCalledExactlyOnceWith(flowId, csrfCookie);
  expect(request.readSession).toHaveBeenCalledExactlyOnceWith(
    "ory_kratos_session=old",
  );
  expect(
    await issueSiteIdentity({ ...verification(), verification: target }),
  ).toBeDefined();
});

it("skips a confirmation for another address even when the session was recently verified", async () => {
  const request = pending();
  const flow = await request.readFlow();
  for (const node of flow.ui.nodes) {
    node.attributes.value = "other@example.invalid";
  }
  request.readFlow.mockResolvedValue(flow);
  const target = await prepareSiteVerification(request);
  expect(target).toBeUndefined();
  const completed = verification();
  expect(
    await issueSiteIdentity({ ...completed, verification: target }),
  ).toBeUndefined();
  expect(completed.readSession).not.toHaveBeenCalled();
  request.readSession.mockResolvedValue(session());
  expect(await prepareSiteVerification(request)).toBeUndefined();
  const alreadyVerified = pending();
  alreadyVerified.readSession.mockResolvedValue(session());
  expect(await prepareSiteVerification(alreadyVerified)).toBeUndefined();
});

it("requires a unique target on this pending browser flow and skips failed reads", async () => {
  const request = pending();
  const flow = await request.readFlow();
  for (const changes of [
    { id: "different" },
    { type: "api" },
    { state: "passed_challenge" },
    { ui: { nodes: [] } },
    { ui: { nodes: [...flow.ui.nodes, ...flow.ui.nodes] } },
    {
      ui: {
        nodes: [
          {
            group: "code",
            attributes: { name: "email", type: "email", value: email },
          },
        ],
      },
    },
  ]) {
    request.readFlow.mockResolvedValue({ ...flow, ...changes });
    expect(await prepareSiteVerification(request)).toBeUndefined();
  }
  request.readFlow.mockResolvedValue(flow);
  const expired = session();
  expired.expires_at = new Date(0).toISOString();
  for (const address of expired.identity.verifiable_addresses) {
    address.verified = false;
  }
  request.readSession.mockResolvedValueOnce(expired);
  expect(await prepareSiteVerification(request)).toBeUndefined();
  request.readFlow.mockRejectedValue(new Error("Kratos unavailable"));
  expect(await prepareSiteVerification(request)).toBeUndefined();
});

it("makes no extra calls on resends, missing cookies, token requests or disabled handoffs", async () => {
  const request = pending();
  const { headers, body, originalUrl } = request;
  for (const change of [
    { body: { ...body, email } },
    { body: { method: "code", email } },
    { body: null },
    { headers: { ...headers, cookie: input().headers.cookie } },
    { headers: { ...headers, authorization: "Bearer synthetic" } },
    { headers: { ...headers, "x-session-token": "synthetic" } },
    { headers: { ...headers, "sec-gpc": "1" } },
    { headers: { ...headers, origin: "https://stage.hash.ai" } },
    { originalUrl: `${originalUrl}&flow=${flowId}` },
    { method: "GET" },
  ]) {
    expect(
      await prepareSiteVerification({ ...request, ...change }),
    ).toBeUndefined();
  }
  vi.stubEnv("SITE_IDENTITY_HANDOFF_ENABLED", "false");
  expect(await prepareSiteVerification(request)).toBeUndefined();
  expect(request.readFlow).not.toHaveBeenCalled();
  expect(request.readSession).not.toHaveBeenCalled();
});

it("requires the same flow, session, identity and primary address on completion", async () => {
  const request = verification();
  const target = request.verification;
  for (const update of [
    { flowId: "other" },
    { identityId: "other" },
    { sessionId: "other" },
    { email: "other@example.invalid" },
  ]) {
    expect(
      await issueSiteIdentity({
        ...request,
        verification: { ...target, ...update },
      }),
    ).toBeUndefined();
  }
  for (const update of [
    { id: "other" },
    { type: "api" },
    { state: "sent_email" },
  ]) {
    const body = Buffer.from(
      JSON.stringify({
        id: flowId,
        state: "passed_challenge",
        type: "browser",
        ...update,
      }),
    );
    expect(await issueSiteIdentity({ ...request, body })).toBeUndefined();
  }
});

it("allows a small forward skew without extending freshness or the proof lifetime", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-10T10:00:00Z"));
  const now = Math.floor(Date.now() / 1000);
  for (const offset of [-61, -60, 1, 5, 6]) {
    const request = verification();
    const current = session();
    for (const address of current.identity.verifiable_addresses) {
      address.verified_at = new Date((now + offset) * 1000).toISOString();
    }
    request.readSession.mockResolvedValue(current);
    const proof = await issueSiteIdentity(request);
    if (offset < -60 || offset > 5) {
      expect(proof).toBeUndefined();
    } else {
      const { payload } = await jwtDecrypt(proof ?? "", key);
      expect(payload.iat).toBe(now);
      expect(payload.exp).toBe(now + 60);
    }
  }
});

it("accepts only a completed session with the default Kratos app return", async () => {
  const request = input();
  const home = {
    action: "redirect_browser_to",
    redirect_browser_to: `${origin}/`,
  };
  const complete = (actions: unknown) =>
    issueSiteIdentity({
      ...request,
      body: Buffer.from(
        JSON.stringify({ session: { id: "session" }, continue_with: actions }),
      ),
    });
  for (const actions of [
    home,
    [null],
    [home, { action: "show_verification_ui" }],
    [{ ...home, redirect_browser_to: `${origin}/signin?aal=aal2` }],
    [{ ...home, redirect_browser_to: "https://other.invalid/" }],
  ]) {
    expect(await complete(actions)).toBeUndefined();
  }
  expect(request.readSession).not.toHaveBeenCalled();
  expect(await complete([home])).toBeDefined();
  request.readSession.mockRejectedValue(new Error("Second factor required"));
  expect(await complete([home])).toBeUndefined();
});
