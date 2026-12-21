// oxlint-disable-next-line typescript/triple-slash-reference -- an ambient declaration a host must see without importing it
/// <reference path="./client/hosts/petrinaut/markdown-raw.d.ts" />

/**
 * `@hashintel/brunch-agent/ui`: Brunch's React client: its Petrinaut plugin,
 * assistant hook, chat, cards, ledger tab and voice controls. Ships
 * `panda.buildinfo.json` for hosts' Panda extraction.
 */

export * from "./client/ui/panel/brunch-provider";
export * from "./client/ui/panel/panel";
export type {
  PetrinautAiChatTransport,
  PetrinautAiMessage,
  PetrinautAiMessageMetadata,
  PetrinautAiTransport,
} from "./client/hosts/petrinaut/chat-message";
export type { PetrinautAiStopResult } from "./client/legacy-use-chat/request-stop";
export type { BrunchConversationPointer } from "./client/hosts/petrinaut/document-conversation";
export * from "./client/tools/ai-automatic-tool";
export * from "./client/ui/panel/petrinaut";
export {
  BrunchAssistantContext,
  brunchPlugin,
  type BrunchAssistantHost,
} from "./client/ui/panel/editor-api-plugin";
export { WithBrunchEditorApi } from "./client/ui/editor-api";
export type { BrunchEditorApi } from "./client/hosts/petrinaut/editor-api";
export * from "./client/ui/panel/interview-budget-control";
export * from "./client/hosts/petrinaut/brunch-petrinaut-tools";
export * from "./client/ui/cards/brunch-tool-presentation";
export { hashPetrinautHostTools } from "./client/hosts/hash/hash-petrinaut-host-tools";
export {
  createHashPetrinautSaveTool,
  type BrunchDocumentSaveState,
  type BrunchHostSave,
  type ReadBrunchDocumentSaveState,
} from "./client/hosts/hash/hash-petrinaut-save";
export * from "./client/hosts/petrinaut/document-revision";
export * from "./client/ui/panel/use-brunch-assistant";
export * from "./client/ui/voice/session/voice-interview-control";
export * from "./client/ui/voice/use-conversation-words";
export {
  createBrunchMutationAdmission,
  createBrunchMutationApprovalCoordinator,
} from "./client/ui/cards/brunch-mutation-approval";
export { approvalOptionsFor } from "./client/tools/approval-policy";
