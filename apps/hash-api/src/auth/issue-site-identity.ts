import { createHash, randomUUID } from "node:crypto";

import { EncryptJWT } from "jose";

import type { IncomingHttpHeaders } from "node:http";

type Session = {
  id: string;
  active?: boolean;
  expires_at?: string;
  identity?: {
    state?: string;
    traits: unknown;
    verifiable_addresses?: {
      via: string;
      value: string;
      verified: boolean;
      verified_at?: string;
    }[];
  };
};

type Completion = {
  method: string;
  originalUrl: string;
  headers: IncomingHttpHeaders;
  status?: number;
  setCookies?: string[];
  body: Buffer;
  readSession: (cookie: string) => Promise<Session>;
};

const appOrigin = "https://app.hash.ai";
const cookieValue = (cookies: string[], name: string) => {
  const values = cookies
    .map((cookie) => cookie.trim())
    .filter((cookie) => cookie.startsWith(`${name}=`));
  return values.length === 1 ? values[0]?.slice(name.length + 1) : undefined;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const verifiedAddress = (identity: Session["identity"]) => {
  if (identity?.state !== "active" || !isRecord(identity.traits)) {
    return undefined;
  }
  const { emails } = identity.traits;
  if (!Array.isArray(emails) || typeof emails[0] !== "string") {
    return undefined;
  }
  const primary = emails[0].trim().toLowerCase();
  if (!/^[^\s@]{1,128}@[^\s@]{1,190}$/u.test(primary)) {
    return undefined;
  }
  return identity.verifiable_addresses?.find(
    (address) =>
      address.verified === true &&
      address.via === "email" &&
      address.value.trim().toLowerCase() === primary,
  );
};

/** Only successful browser flow responses from the Kratos proxy can issue a proof. */
export const issueSiteIdentity = async ({
  method,
  originalUrl,
  headers,
  status,
  setCookies,
  body,
  readSession,
}: Completion): Promise<string | undefined> => {
  const key = process.env.SITE_IDENTITY_HANDOFF_KEY;
  if (
    process.env.SITE_IDENTITY_HANDOFF_ENABLED !== "true" ||
    !key ||
    !/^[0-9a-f]{64}$/iu.test(key) ||
    process.env.FRONTEND_URL !== appOrigin ||
    method !== "POST" ||
    status !== 200 ||
    headers.origin !== appOrigin ||
    headers["sec-gpc"] === "1" ||
    headers["x-session-token"] ||
    !headers.cookie ||
    body.length > 256 * 1024
  ) {
    return undefined;
  }
  const path = originalUrl.split("?")[0];
  const login = path === "/auth/self-service/login";
  if (!login && path !== "/auth/self-service/verification") {
    return undefined;
  }

  try {
    const cookies = headers.cookie.split(";");
    const visitor = cookieValue(cookies, "_ha");
    if (!visitor || !/^v1\.[\w-]{1,512}\.[\w-]{43}$/u.test(visitor)) {
      return undefined;
    }
    const result: unknown = JSON.parse(body.toString("utf8"));
    if (!isRecord(result)) {
      return undefined;
    }
    const sessionId = isRecord(result.session) ? result.session.id : undefined;
    if (login) {
      if (
        typeof sessionId !== "string" ||
        !sessionId ||
        result.session_token ||
        (result.continue_with !== undefined &&
          (!Array.isArray(result.continue_with) ||
            result.continue_with.length > 0))
      ) {
        return undefined;
      }
    } else if (
      result.state !== "passed_challenge" ||
      result.type !== "browser"
    ) {
      return undefined;
    }

    // Login may rotate the session. A second factor can complete on the original cookie.
    const sessionName = "ory_kratos_session";
    const updated = (setCookies ?? [])
      .filter((cookie) => cookie.startsWith(`${sessionName}=`))
      .map((cookie) => cookie.split(";")[0] ?? "");
    const sessionCookie = cookieValue(
      updated.length ? updated : cookies,
      sessionName,
    );
    if (!sessionCookie) {
      return undefined;
    }
    const issued = Math.floor(Date.now() / 1000);
    const session = await readSession(`${sessionName}=${sessionCookie}`);
    const expires = Math.floor(Date.parse(session.expires_at ?? "") / 1000);
    if (
      !session.active ||
      !(expires > issued) ||
      (login && session.id !== sessionId)
    ) {
      return undefined;
    }
    const address = verifiedAddress(session.identity);
    if (!address) {
      return undefined;
    }
    if (!login) {
      const verified = Math.floor(Date.parse(address.verified_at ?? "") / 1000);
      if (!(verified >= issued - 60 && verified <= issued)) {
        return undefined;
      }
    }

    return await new EncryptJWT({
      event: login ? "login" : "email-confirmation",
      email: address.value.trim().toLowerCase(),
      visitor: createHash("sha256").update(visitor).digest("base64url"),
    })
      .setProtectedHeader({
        alg: "dir",
        enc: "A256GCM",
        typ: "site-identity+jwt",
      })
      .setIssuer(appOrigin)
      .setAudience("https://hash.ai/api/a/identity")
      .setIssuedAt(issued)
      .setExpirationTime(Math.min(issued + 60, expires))
      .setJti(randomUUID())
      .encrypt(Buffer.from(key, "hex"));
  } catch {
    // Authentication must still complete if the optional proof cannot be issued.
    return undefined;
  }
};
