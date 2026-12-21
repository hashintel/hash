/**
 * `@hashintel/brunch-agent/server/http`: web-standard helpers a HASH agent
 * server composes into its own routes, with no framework: exact CORS origin
 * lists, the HASH session's actor, the per-actor turn budget, a
 * conversation's instance ID, and SSE heartbeats. Each takes and returns
 * `Request`, `Headers`, `Response` or plain values; the routes, their
 * answers and the environment they read stay the host's. Node only: the
 * session cache and instance IDs use `node:crypto`.
 */

export {
  exactHttpOrigin,
  parseCorsAllowedOrigins,
  type CorsOriginListOptions,
} from "./http/cors-origins";
export {
  conversationInstanceId,
  ownsConversationInstance,
  type ConversationIdentity,
} from "./http/conversation-instance";
export {
  hashSessionActorResolver,
  hashSessionCookie,
  type HashSessionActor,
  type SessionActorCache,
  type SessionCheckWarning,
} from "./http/hash-session-actor";
export {
  hashTurnBudget,
  turnSubmissionsPerMinute,
  type TurnAdmission,
  type TurnWindows,
} from "./http/hash-turn-limit";
export {
  defaultSseHeartbeatMs,
  sseHeartbeatComment,
  withSseHeartbeat,
} from "./http/sse-heartbeat";
