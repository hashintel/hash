/**
 * A plain Node consumer of `@hashintel/brunch-agent/server/http`, as a
 * Node-only host such as the HASH agent server would write one: checked with
 * NodeNext resolution and no DOM, and run by Node itself, which loads the
 * built package by its name. `server-http-export.test.ts` does both. Each
 * helper's behaviour is the library's own tests'; this checks that the
 * built entry and its declarations serve them.
 */
import {
  conversationInstanceId,
  exactHttpOrigin,
  hashSessionActorResolver,
  hashTurnBudget,
  ownsConversationInstance,
  parseCorsAllowedOrigins,
  sseHeartbeatComment,
  withSseHeartbeat,
  type ConversationIdentity,
  type HashSessionActor,
  type TurnAdmission,
} from "@hashintel/brunch-agent/server/http";

type IsAny<Type> = 0 extends 1 & Type ? true : false;

// Fails to compile if the entry's types collapse to `any`.
const actorIsTyped: IsAny<HashSessionActor> = false;
const admissionIsTyped: IsAny<TurnAdmission> = false;
const identityIsTyped: IsAny<ConversationIdentity> = false;
const heartbeatIsTyped: IsAny<ReturnType<typeof withSseHeartbeat>> = false;

// No session cookie: refused before any hash-api call.
const resolveActor = hashSessionActorResolver({
  apiOrigin: "http://127.0.0.1:1",
  logWarning: () => {},
});
const refused = await resolveActor(
  new Request("http://agent.test/", { headers: { cookie: "other=1" } }),
);
const webId = refused.kind === "actor" ? refused.webId : undefined;
// @ts-expect-error Only an actor names a web.
const unnarrowedWebId: unknown = refused.webId;

const admission: TurnAdmission = hashTurnBudget()("hash:web-1");

const identity: ConversationIdentity = {
  actorKey: "brunch-owner",
  conversationId: "conversation-1",
};
const instanceId = conversationInstanceId(identity);

const heartbeat = withSseHeartbeat(
  new Response("data: 1\n\n", {
    status: 202,
    headers: { "content-type": "text/event-stream", "content-length": "9" },
  }),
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
    session: { refused, webId: webId ?? null },
    unnarrowedWebId: unnarrowedWebId ?? null,
    admission,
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
      contentLength: heartbeat.headers.get("content-length"),
      text: await heartbeat.text(),
      comment: sseHeartbeatComment,
    },
  }),
);
