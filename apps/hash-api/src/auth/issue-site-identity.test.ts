import { createHash, randomBytes } from "node:crypto";

import { jwtDecrypt } from "jose";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { issueSiteIdentity } from "./issue-site-identity";

const key = randomBytes(32);
const visitor = `v1.c2lnbmVk.${"a".repeat(43)}`;
const origin = "https://app.hash.ai";
const email = "test@example.invalid";
const session = () => ({
  id: "session",
  active: true,
  expires_at: new Date(Date.now() + 120000).toISOString(),
  identity: {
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
const verification = () => ({
  ...input(),
  originalUrl: "/auth/self-service/verification?flow=unused",
  setCookies: [],
  body: Buffer.from(
    JSON.stringify({ state: "passed_challenge", type: "browser" }),
  ),
});

beforeEach(() => {
  vi.stubEnv("SITE_IDENTITY_HANDOFF_ENABLED", "true");
  vi.stubEnv("SITE_IDENTITY_HANDOFF_KEY", key.toString("hex"));
  vi.stubEnv("FRONTEND_URL", origin);
});
afterEach(() => {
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
    { headers: { ...headers, cookie: "_ha=anonymous" } },
    { headers: { ...headers, cookie: `${headers.cookie}; _ha=${visitor}` } },
    { body: Buffer.from("invalid") },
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
