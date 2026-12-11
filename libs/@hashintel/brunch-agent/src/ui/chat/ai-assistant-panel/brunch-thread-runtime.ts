import { useMemo } from "react";

import { brunchTools } from "@hashintel/brunch-agent";

import { experimentCardEntries } from "./ai-assistant-contents/experiment-card";
import { getInteractiveTool } from "./interactive-tools/registry";
import {
  useInteractiveToolkit,
  useInteractiveToolResults,
} from "./interactive-tools/toolkit";

import type { ConversationRuntimeProviderProps } from "../../conversation-runtime";
import type { PetrinautAiInteractiveTool } from "../ai-interactive-tool";
import type { OnInteractiveToolSubmit } from "./ai-assistant-contents/tool-call-words";

const noHiddenToolNames: ReadonlySet<string> = new Set();

/**
 * How Brunch's chat reads its tool calls, for `ConversationRuntimeProvider`:
 * the toolkit that draws its cards, where their answers go, the calls it
 * leaves out (the offered answers, which show on the composer, and any tool
 * the host hides), and the calls that wait on the person: a work tool's
 * decision, while its call is one the tool handles.
 */
export const useBrunchThreadRuntime = ({
  interactiveTools,
  hiddenToolNames = noHiddenToolNames,
  onInteractiveToolSubmit,
}: {
  interactiveTools: readonly PetrinautAiInteractiveTool[];
  hiddenToolNames?: ReadonlySet<string>;
  onInteractiveToolSubmit?: OnInteractiveToolSubmit;
}): Pick<
  ConversationRuntimeProviderProps,
  "toolkit" | "onAddToolResult" | "hiddenToolNames" | "awaitsPerson"
> => {
  const toolkit = useInteractiveToolkit(
    interactiveTools,
    experimentCardEntries,
  );
  const onAddToolResult = useInteractiveToolResults(
    interactiveTools,
    onInteractiveToolSubmit,
  );
  const hidden = useMemo(
    () => new Set([brunchTools.offerAnswers, ...hiddenToolNames]),
    [hiddenToolNames],
  );
  // A card prepares in place; only a work tool's decision asks the person.
  const awaitsPerson = useMemo(
    () => (call: { toolName: string; toolCallId: string; input: unknown }) => {
      const tool = getInteractiveTool(call, interactiveTools);
      return tool !== undefined && tool.placement !== "card";
    },
    [interactiveTools],
  );
  return { toolkit, onAddToolResult, hiddenToolNames: hidden, awaitsPerson };
};
