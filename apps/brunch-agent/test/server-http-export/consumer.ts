/**
 * A plain Node consumer of `@hashintel/brunch-agent/server/http`, as a
 * Node-only host such as the HASH agent server would write one: checked with
 * NodeNext resolution and no DOM, and run by Node itself, which loads the
 * built package by its name. `server-http-export.test.ts` does both. The
 * session check asks a hash-api stand-in on a local port.
 */
import { once } from "node:events";
import { createServer } from "node:http";

import {
  conversationInstanceId,
  exactHttpOrigin,
  hashSessionActorResolver,
  hashSessionCookie,
  hashTurnBudget,
  ownsConversationInstance,
  parseCorsAllowedOrigins,
  sseHeartbeatComment,
  turnSubmissionsPerMinute,
  withSseHeartbeat,
  type ConversationIdentity,
  type HashSessionActor,
  type TurnAdmission,
} from "@hashintel/brunch-agent/server/http";

import type { AddressInfo } from "node:net";

type IsAny<Type> = 0 extends 1 & Type ? true : false;

// Fails to compile if the entry's types collapse to `any`.
const actorIsTyped: IsAny<HashSessionActor> = false;
const admissionIsTyped: IsAny<TurnAdmission> = false;
const identityIsTyped: IsAny<ConversationIdentity> = false;
const heartbeatIsTyped: IsAny<ReturnType<typeof withSseHeartbeat>> = false;

const hashApi = createServer((request, response) => {
  response.writeHead(200, { "content-type": "application/json" });
  response.end(
    JSON.stringify(
      request.headers.cookie === `${hashSessionCookie}=owner`
        ? {
            data: {
              sessionAccount: { webId: "web-1", accountSignupComplete: true },
            },
          }
        : { errors: [{ extensions: { code: "FORBIDDEN" } }] },
    ),
  );
});
hashApi.listen(0, "127.0.0.1");
await once(hashApi, "listening");
const warnings: string[] = [];
const resolveActor = hashSessionActorResolver({
  apiOrigin: `http://127.0.0.1:${(hashApi.address() as AddressInfo).port}`,
  logWarning: (message) => warnings.push(message),
});
const sessionRequest = (session: string) =>
  new Request("http://agent.test/conversations/c", {
    headers: { cookie: `other=1; ${hashSessionCookie}=${session}` },
  });
const actor = await resolveActor(sessionRequest("owner"));
const signedOut = await resolveActor(sessionRequest("signed-out"));
hashApi.close();
const webId = actor.kind === "actor" ? actor.webId : undefined;
// @ts-expect-error Only an actor names a web.
const unnarrowedWebId: unknown = signedOut.webId;

const admit = hashTurnBudget();
const admissions: TurnAdmission[] = Array.from(
  { length: turnSubmissionsPerMinute + 1 },
  () => admit("hash:web-1"),
);
const refusal = admissions.at(-1);

const identity: ConversationIdentity = {
  actorKey: "brunch-owner",
  conversationId: "conversation-1",
};
const instanceId = conversationInstanceId(identity);

const heartbeat = withSseHeartbeat(
  new Response(
    new ReadableStream<Uint8Array>({
      start: (controller) => {
        controller.enqueue(new TextEncoder().encode("data: 1\n\n"));
        setTimeout(() => controller.close(), 40);
      },
    }),
    { status: 202, headers: { "content-type": "text/event-stream" } },
  ),
  { intervalMs: 10 },
);

process.stdout.write(
  JSON.stringify({
    resolved: import.meta.resolve("@hashintel/brunch-agent/server/http"),
    typed: [actorIsTyped, admissionIsTyped, identityIsTyped, heartbeatIsTyped],
    origins: {
      exact: exactHttpOrigin("https://App.Example.com/"),
      wildcardRefused: exactHttpOrigin("https://*.example.com") ?? null,
      list: parseCorsAllowedOrigins(
        "https://a.example.com, https://*.b.example.com",
        { variable: "HOST_ORIGINS", wildcards: true },
      ),
    },
    actor,
    webId,
    signedOut,
    unnarrowedWebId: unnarrowedWebId ?? null,
    warnings,
    admissions: {
      allowed: admissions.filter(({ allowed }) => allowed).length,
      refusal,
    },
    instance: {
      instanceId,
      owned: ownsConversationInstance(identity, instanceId),
      foreign: ownsConversationInstance(
        { ...identity, actorKey: "another" },
        instanceId,
      ),
    },
    heartbeat: {
      status: heartbeat.status,
      contentType: heartbeat.headers.get("content-type"),
      beats: (await heartbeat.text()).split(sseHeartbeatComment).length - 1,
    },
  }),
);
