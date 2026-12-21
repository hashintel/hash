import {
  createContext,
  use,
  useLayoutEffect,
  useState,
  type ReactNode,
} from "react";

import { css } from "@hashintel/ds-helpers/css";

import { brunchEditorPlugin } from "../../hosts/petrinaut/editor-api";
import { AiAssistantPanel } from "./panel";

import type { PetrinautAiAssistant } from "./petrinaut";
import type { PluginHook } from "@hashintel/petrinaut/ui/plugin";

/**
 * Brunch's assistant, between the host that assembles it outside the editor
 * and the plugin that renders it inside. `BrunchProvider` provides it above
 * `<Petrinaut>`. The plugin's content calls `show` while the editor shows
 * Brunch's assistant on a document, and the host assembles `assistant` for
 * that document only.
 */
export interface BrunchAssistantHost {
  /** Brunch's assistant, or `null` until the host binds its conversation. */
  readonly assistant: PetrinautAiAssistant | null;
  /**
   * Marks Brunch's assistant as shown on the document with `documentId`, and
   * returns the call that unmarks it.
   */
  readonly show: (documentId: string) => () => void;
}

export const BrunchAssistantContext = createContext<BrunchAssistantHost | null>(
  null,
);

const connectingStyle = css({
  margin: "auto",
  color: "neutral.s90",
  fontSize: "sm",
});

/**
 * Brunch's panel content. The editor mounts it only while it shows Brunch's
 * assistant, so it marks Brunch as shown on `documentId` for the host, which
 * connects Brunch only then, and renders `children` once the host has bound
 * the conversation.
 */
const BrunchAssistantContent = ({
  documentId,
  children,
}: {
  documentId: string;
  children: (assistant: PetrinautAiAssistant) => ReactNode;
}) => {
  const host = use(BrunchAssistantContext);
  // Optional so the hook below runs before the missing-provider throw.
  const show = host?.show;
  // Before paint, so the host's assistant replaces this frame unseen.
  useLayoutEffect(() => show?.(documentId), [show, documentId]);

  if (host === null) {
    throw new Error("BrunchAssistantContext has no provider above <Petrinaut>");
  }
  return host.assistant === null ? (
    <p className={connectingStyle} role="status">
      Connecting to Brunch…
    </p>
  ) : (
    children(host.assistant)
  );
};

/**
 * Renders Brunch's chat as the editor's assistant, and hands its `api` to
 * Brunch's cards.
 */
const useBrunchPlugin: PluginHook<typeof brunchEditorPlugin> = (api) => {
  // The empty-net prompt's text, which the chat consumes once.
  const [promptText, setPromptText] = useState<string | null>(null);

  return {
    provides: api,
    assistant: {
      content: (
        <BrunchAssistantContent documentId={api.document.id}>
          {(assistant) => (
            <AiAssistantPanel
              aiAssistant={assistant}
              api={api}
              initialMessage={promptText}
              onInitialMessageConsumed={() => setPromptText(null)}
            />
          )}
        </BrunchAssistantContent>
      ),
      // The prompt offers text only; Voice starts from the chat's composer.
      onPrompt: setPromptText,
    },
  };
};

/** Brunch's assistant: its chat fills the assistant panel while the editor shows it. */
export const brunchPlugin = brunchEditorPlugin(useBrunchPlugin);
