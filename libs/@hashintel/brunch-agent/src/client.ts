/**
 * `@hashintel/brunch-agent/client`: Brunch's browser runtime, with no React
 * value imports. Exports the Flue adapter, the panel transport and its
 * conversation tracker, conversation IDs, the client tool-name sets, the
 * in-band browser-call runner, canonical speech selection, the OpenAI
 * Realtime session, the Realtime bridge, and the page session (`openSession`)
 * with the thread source and view it gives a host; the rest of `src/client/` is
 * internal. Imports the contracts root by package name, its own entry, and
 * `src/contracts/` by relative path; the one allowed exception is a type-only
 * import from `src/client/ui/` by relative path (see the README).
 */

export * from "./client/legacy-use-chat/replay-adapter";
export * from "./client/legacy-use-chat/chat-transport";
export {
  brunchEvaluationConversationIdFrom,
  getOrCreateBrunchConversationId,
  ordinaryConstructionConversationIdFrom,
  replaceBrunchConversationId,
} from "./client/hosts/petrinaut/document-conversation";
export * from "./client/tools/brunch-client-tools";
export { createInBandBrowserCalls } from "./client/tools/in-band-browser-call";
export * from "./client/voice/live/canonical-speech";
export * from "./client/voice/realtime/openai-realtime-session";
export * from "./client/voice/realtime/realtime-brunch-bridge";
export type { ThreadSource, ThreadView } from "./client/thread/view";
export * from "./client/flue/open-session";
