/**
 * `@hashintel/brunch-agent/client`: Brunch's browser runtime, with no React
 * value imports. Exports the Flue adapter, the panel transport and its
 * conversation tracker, conversation IDs, the client tool-name sets, the
 * in-band browser-call runner, canonical speech selection, the OpenAI
 * Realtime session, the Realtime bridge, and the conversation session with
 * the source and view it gives a host; the rest of `src/client/` is
 * internal. Imports the contracts root by package name, its own entry, and
 * `src/shared/` by relative path; the one allowed exception is a type-only
 * import from `./ui/chat` by relative path (see the README).
 */

export * from "./client/brunch-flue-adapter";
export * from "./client/brunch-panel-transport";
export * from "./client/conversation/brunch-conversation-id";
export { messageReferences } from "./client/references/message-references";
export * from "./client/tools/brunch-client-tools";
export { createInBandBrowserCalls } from "./client/tools/in-band-browser-call";
export * from "./client/voice/live/canonical-speech";
export * from "./client/voice/realtime/openai-realtime-session";
export * from "./client/voice/realtime/realtime-brunch-bridge";
export type {
  ConversationSource,
  ConversationView,
} from "./client/conversation/conversation-view";
export * from "./client/flue/conversation-session";
