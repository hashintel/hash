import type {
  DataMessagePartComponent,
  ToolCallMessagePartComponent,
} from "@assistant-ui/react";

/**
 * A component a host registers with the conversation runtime, keyed by a tool
 * name or a data-part name. The provider mounts it as an assistant-ui tool UI
 * or data UI, so a host adds one without editing the chat. `render` must be a
 * stable component, defined once rather than inline, since assistant-ui
 * registers the UI again whenever `render` changes identity.
 */
export type ConversationBlock =
  | {
      readonly kind: "tool";
      readonly toolName: string;
      readonly render: ToolCallMessagePartComponent;
    }
  | {
      readonly kind: "data";
      /** The data part's name, without the AI SDK's `data-` prefix. */
      readonly name: string;
      readonly render: DataMessagePartComponent;
    };
