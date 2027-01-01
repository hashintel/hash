import { DefaultChatTransport } from "ai";

import {
  definePetrinautPlugin,
  type PluginHook,
  type TextEditRequest,
} from "@hashintel/petrinaut/ui/plugin";

import {
  stockChatEndpoint,
  stockEditEndpoint,
} from "../../local-storage-demo/assistant-selection";
import { AssistantChat } from "./chat/assistant-chat";
import { useAssistantChatStart } from "./chat/assistant-chat-start";
import { chatWindowKinds, chatWindows } from "./chat/chat-windows";
import { requestEdit } from "./edit/request-edit";
import { useLocalStorageAiMessages } from "./plugin/use-local-storage-ai-messages";

import type { PetrinautAiMessage } from "./chat/ai-message";

const PetrinautAiPlugin = definePetrinautPlugin({
  id: "website.petrinaut-ai",
  name: "Petrinaut AI",
  description:
    "Petrinaut's own assistant, with the transcript saved per document in this browser.",
  author: "HASH",
  access: {
    document: "write",
    experiments: "write",
    editor: "write",
    windows: "write",
  },
  assistant: true,
  textEdit: true,
  windowKinds: chatWindowKinds,
});

/** One transport serves every document. */
const transport = new DefaultChatTransport<PetrinautAiMessage>({
  api: stockChatEndpoint,
});

/** Writes the text of an input of the editor. It keeps nothing, so one serves every document. */
const edit = (request: TextEditRequest) =>
  requestEdit(stockEditEndpoint, request);

const usePetrinautAiPlugin: PluginHook<typeof PetrinautAiPlugin> = (api) => {
  const [messages, setMessages, ready] = useLocalStorageAiMessages(
    api.document.id,
  );
  const chatStart = useAssistantChatStart();

  return {
    assistant: {
      // The chat starts from the stored transcript, so it waits for storage.
      content: ready && (
        <AssistantChat
          key={api.document.id}
          api={api}
          transport={transport}
          messages={messages}
          // Clear reports no messages, which removes the saved transcript.
          onMessages={(next) => setMessages(next.length > 0 ? next : undefined)}
          start={chatStart.start}
          onStartHandled={chatStart.onStartHandled}
        />
      ),
      onPrompt: chatStart.onPrompt,
    },
    textEdit: { edit },
    windowKinds: chatWindows(api),
  };
};

/** Petrinaut's own assistant, with each document's transcript saved in this browser. */
export const petrinautAiPlugin = PetrinautAiPlugin(usePetrinautAiPlugin);
