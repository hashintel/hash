/**
 * `@hashintel/brunch-agent/client`: Brunch's browser runtime, with no React
 * value imports. Exports the Flue adapter, the panel transport and its
 * conversation tracker, conversation IDs, the client tool-name sets, the
 * in-band browser-call runner, canonical speech selection, the OpenAI
 * Realtime session and the Realtime bridge; the rest of `src/client/` is
 * internal. Imports the contracts root by package name, its own entry, and
 * `src/shared/` by relative path; the one allowed exception is a type-only
 * import from `./ui/chat` by relative path (see the README).
 */

export * from "./client/brunch-flue-adapter";
export * from "./client/brunch-panel-transport";
export * from "./client/conversation/brunch-conversation-id";
export * from "./client/tools/brunch-client-tools";
export { createInBandBrowserCalls } from "./client/tools/in-band-browser-call";
export * from "./client/voice/live/canonical-speech";
export * from "./client/voice/realtime/openai-realtime-session";
export * from "./client/voice/realtime/realtime-brunch-bridge";
export type * from "./client/conversation/conversation-record";
export type * from "./client/conversation/conversation-view";
export { selectConversationView } from "./client/conversation/select-conversation-view";
export * from "./client/flue/observe-conversation";
export * from "./client/conversation/reduce-conversation";
export type * from "./client/conversation/conversation-backend";
export * from "./client/conversation/send-refusal";
export * from "./client/conversation/conversation-store";
export { selectConversationStateView } from "./client/conversation/select-conversation-state-view";
export * from "./client/flue/flue-conversation-backend";
export * from "./client/conversation/conversation-approvals";
export * from "./client/conversation/conversation-source";
export * from "./client/flue/conversation-session";
