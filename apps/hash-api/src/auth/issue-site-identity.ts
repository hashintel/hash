import { createHash, randomUUID } from "node:crypto";

import { EncryptJWT } from "jose";

import { normalizeEmail } from "@local/hash-isomorphic-utils/normalize";

import type { IncomingHttpHeaders } from "node:http";

type Session = {
  id: string;
  active?: boolean;
  expires_at?: string;
  identity?: {
    id: string;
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

export type SiteVerification = {
  flowId: string;
  sessionId: string;
  identityId: string;
  email: string;
};

type Completion = {
  verification?: SiteVerification;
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

const sessionName = "ory_kratos_session";
const clockToleranceMs = 5_000;

const primaryAddress = (identity: Session["identity"]) => {
  if (identity?.state !== "active" || !isRecord(identity.traits)) {
    return undefined;
  }
  const { emails } = identity.traits;
  if (!Array.isArray(emails) || typeof emails[0] !== "string") {
    return undefined;
  }
  const primary = normalizeEmail(emails[0]);
  if (!/^[^\s@]{1,128}@[^\s@]{1,190}$/u.test(primary)) {
    return undefined;
  }
  const matches = identity.verifiable_addresses?.filter(
    (address) =>
      address.via === "email" && normalizeEmail(address.value) === primary,
  );
  return matches?.length === 1 ? matches[0] : undefined;
};

const handoffKey = (method: string, headers: IncomingHttpHeaders) => {
  const key = process.env.SITE_IDENTITY_HANDOFF_KEY;
  if (
    process.env.SITE_IDENTITY_HANDOFF_ENABLED === "true" &&
    process.env.FRONTEND_URL === appOrigin &&
    method === "POST" &&
    headers.origin === appOrigin &&
    (headers["sec-gpc"] === undefined || headers["sec-gpc"] === "0") &&
    headers["x-session-token"] === undefined &&
    headers.authorization === undefined &&
    key &&
    /^[0-9a-f]{64}$/iu.test(key)
  ) {
    return key;
  }
  return undefined;
};

const visitorCookie = (cookies: string[]) => {
  const visitor = cookieValue(cookies, "_ha");
  return visitor && /^v1\.[\w-]{1,512}\.[\w-]{43}$/u.test(visitor)
    ? visitor
    : undefined;
};

const verificationFlowId = (url: string) =>
  /^\/auth\/self-service\/verification\?flow=([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/u.exec(
    url,
  )?.[1];

// Kratos replaces the UI on success. Its pending code flow carries the
// destination in the resend button for both signup and requested emails.
const pendingEmail = (flow: unknown, flowId: string) => {
  if (
    !isRecord(flow) ||
    flow.id !== flowId ||
    flow.type !== "browser" ||
    flow.state !== "sent_email" ||
    !isRecord(flow.ui) ||
    !Array.isArray(flow.ui.nodes)
  ) {
    return undefined;
  }
  const targets = flow.ui.nodes.flatMap((node: unknown) => {
    if (
      !isRecord(node) ||
      node.group !== "code" ||
      !isRecord(node.attributes)
    ) {
      return [];
    }
    const { name, type, value } = node.attributes;
    return name === "email" && type === "submit" && typeof value === "string"
      ? [normalizeEmail(value)]
      : [];
  });
  return targets.length === 1 ? targets[0] : undefined;
};

export const prepareSiteVerification = async ({
  method,
  originalUrl,
  headers,
  body,
  readSession,
  readFlow,
}: Pick<Completion, "method" | "originalUrl" | "headers" | "readSession"> & {
  body: unknown;
  readFlow: (id: string, cookie: string) => Promise<unknown>;
}): Promise<SiteVerification | undefined> => {
  const flowId = verificationFlowId(originalUrl);
  if (
    !flowId ||
    !handoffKey(method, headers) ||
    !headers.cookie ||
    !isRecord(body) ||
    body.method !== "code" ||
    typeof body.code !== "string" ||
    !body.code ||
    "email" in body
  ) {
    return undefined;
  }
  const cookies = headers.cookie.split(";").map((cookie) => cookie.trim());
  const sessionCookie = cookieValue(cookies, sessionName);
  // Kratos scopes the anti-CSRF cookie to its public URL. Keep the session
  // and all unrelated cookies out of the flow lookup.
  const csrf = cookies
    .filter((cookie) => /^csrf_token_[a-f0-9]{64}=/u.test(cookie))
    .join("; ");
  if (!visitorCookie(cookies) || !sessionCookie || !csrf) {
    return undefined;
  }

  try {
    const [flow, session] = await Promise.all([
      readFlow(flowId, csrf),
      readSession(`${sessionName}=${sessionCookie}`),
    ]);
    const email = pendingEmail(flow, flowId);
    const address = primaryAddress(session.identity);
    if (
      !email ||
      session.active !== true ||
      !(Date.parse(session.expires_at ?? "") > Date.now()) ||
      !session.id ||
      !session.identity?.id ||
      address?.verified !== false ||
      normalizeEmail(address.value) !== email
    ) {
      return undefined;
    }
    return {
      flowId,
      sessionId: session.id,
      identityId: session.identity.id,
      email,
    };
  } catch {
    // A missing snapshot must not interrupt verification.
    return undefined;
  }
};

// Kratos includes the default app return even after a successful password
// login. Other continuations can still require a challenge or another flow.
const loginComplete = (actions: unknown) => {
  if (actions === undefined) {
    return true;
  }
  if (!Array.isArray(actions)) {
    return false;
  }
  const [action]: unknown[] = actions;
  return (
    actions.length === 0 ||
    (actions.length === 1 &&
      isRecord(action) &&
      action.action === "redirect_browser_to" &&
      action.redirect_browser_to === `${appOrigin}/`)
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
  verification,
}: Completion): Promise<string | undefined> => {
  const key = handoffKey(method, headers);
  if (!key || status !== 200 || !headers.cookie || body.length > 256 * 1024) {
    return undefined;
  }
  const login = originalUrl.split("?")[0] === "/auth/self-service/login";
  if (
    !login &&
    (!verification || verificationFlowId(originalUrl) !== verification.flowId)
  ) {
    return undefined;
  }

  try {
    const cookies = headers.cookie.split(";");
    const visitor = visitorCookie(cookies);
    if (!visitor) {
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
        "session_token" in result ||
        !loginComplete(result.continue_with)
      ) {
        return undefined;
      }
    } else if (
      result.id !== verification?.flowId ||
      result.state !== "passed_challenge" ||
      result.type !== "browser"
    ) {
      return undefined;
    }

    // Login may rotate the session. A second factor can complete on the original cookie.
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
    const session = await readSession(`${sessionName}=${sessionCookie}`);
    const now = Date.now();
    const issued = Math.floor(now / 1000);
    const expires = Math.floor(Date.parse(session.expires_at ?? "") / 1000);
    if (
      session.active !== true ||
      !(expires > issued) ||
      (login && session.id !== sessionId)
    ) {
      return undefined;
    }
    const address = primaryAddress(session.identity);
    if (address?.verified !== true) {
      return undefined;
    }
    const email = normalizeEmail(address.value);
    if (!login) {
      if (
        !verification ||
        verification.sessionId !== session.id ||
        verification.identityId !== session.identity?.id ||
        verification.email !== email
      ) {
        return undefined;
      }
      const verified = Date.parse(address.verified_at ?? "");
      if (!(verified >= now - 60_000 && verified <= now + clockToleranceMs)) {
        return undefined;
      }
    }

    return await new EncryptJWT({
      event: login ? "login" : "email-confirmation",
      email,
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
