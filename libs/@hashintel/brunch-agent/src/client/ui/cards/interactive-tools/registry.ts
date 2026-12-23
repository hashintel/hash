import { getPetrinautAiInteractiveToolDefinition } from "../../../tools/ai-interactive-tool";
import { applyAutoLayoutInteractiveTool } from "./apply-auto-layout-widget";

import type { AiToolOutput } from "../../../hosts/petrinaut/tool-summaries";
import type { PetrinautAiInteractiveTool } from "../../../tools/ai-interactive-tool";
import type { InteractiveToolCall, InteractiveToolDefinition } from "./types";

/**
 * Registry of AI tools that require an inline chat widget for user input.
 *
 * The AI dispatcher consults this map in `onToolCall`: when a tool name has a
 * matching descriptor whose {@link InteractiveToolDefinition.shouldHandle}
 * returns `true`, the dispatcher stores the call as pending instead of
 * invoking the writable callback, and the AI surface renders the registered
 * widget. Once the user interacts with the widget, the surface calls the
 * dispatcher's `onInteractiveToolSubmit` to commit a tool output to the chat.
 *
 * A host tool registered under a built-in's name with `replacesBuiltIn`
 * replaces the built-in for that host: {@link getInteractiveTool} never
 * consults the built-in then, even for a call the host tool declines. Without
 * the flag, the clash is an error.
 */
export const interactiveTools: Record<
  string,
  InteractiveToolDefinition<unknown, AiToolOutput>
> = {
  [applyAutoLayoutInteractiveTool.toolName]:
    applyAutoLayoutInteractiveTool as InteractiveToolDefinition<
      unknown,
      AiToolOutput
    >,
};

export const getInteractiveTool = (
  { toolName, toolCallId, input, approval }: InteractiveToolCall,
  hostTools: readonly PetrinautAiInteractiveTool[] = [],
): InteractiveToolDefinition<unknown, unknown> | undefined => {
  const builtInDescriptor = interactiveTools[toolName];
  const matchingHostTools = hostTools.filter(
    (tool) => tool.toolName === toolName,
  );

  if (matchingHostTools.length > 1) {
    throw new Error(
      `Interactive AI tool registered more than once: ${toolName}`,
    );
  }

  const hostDefinition = matchingHostTools[0]
    ? getPetrinautAiInteractiveToolDefinition(matchingHostTools[0])
    : undefined;
  if (builtInDescriptor && hostDefinition && !hostDefinition.replacesBuiltIn) {
    throw new Error(
      `Host interactive AI tool conflicts with a built-in tool: ${toolName}. Set replacesBuiltIn to replace the built-in.`,
    );
  }
  const descriptor: InteractiveToolDefinition<unknown, unknown> | undefined =
    hostDefinition
      ? {
          toolName: hostDefinition.toolName,
          placement: hostDefinition.placement,
          shouldHandle: (_input, call) =>
            hostDefinition.shouldHandle?.(call) ?? true,
          parseInput: hostDefinition.parseInput,
          parseOutput: hostDefinition.parseOutput,
          fromComposerText: hostDefinition.fromComposerText,
          Widget: hostDefinition.component,
        }
      : (builtInDescriptor as
          | InteractiveToolDefinition<unknown, unknown>
          | undefined);
  if (!descriptor) {
    return undefined;
  }
  return descriptor.shouldHandle(input, { toolCallId, approval })
    ? descriptor
    : undefined;
};

/**
 * The interactive tool that can draw a call, with the call's input as the
 * tool's parser reads it: a tool that handles the call and whose parser
 * accepts its input. A call whose input the parser rejects has no control to
 * answer it with.
 */
export const drawableInteractiveTool = (
  call: InteractiveToolCall,
  hostTools: readonly PetrinautAiInteractiveTool[] = [],
):
  | { definition: InteractiveToolDefinition<unknown, unknown>; input: unknown }
  | undefined => {
  const definition = getInteractiveTool(call, hostTools);
  if (definition === undefined) {
    return undefined;
  }
  try {
    return { definition, input: definition.parseInput(call.input) };
  } catch {
    return undefined;
  }
};

/**
 * Whether a call waits on the person answering it in the chat: a work tool's
 * decision, for a call the tool can draw. A card prepares in place, so its
 * call doesn't.
 */
export const awaitsPerson = (
  call: InteractiveToolCall,
  hostTools: readonly PetrinautAiInteractiveTool[],
): boolean => {
  const drawable = drawableInteractiveTool(call, hostTools);
  return drawable !== undefined && drawable.definition.placement !== "card";
};

/** Resolve a dynamic call only when the host explicitly registered its name. */
export const resolveDynamicInteractiveTool = (
  call: InteractiveToolCall,
  hostTools: readonly PetrinautAiInteractiveTool[],
): InteractiveToolDefinition<unknown, unknown> => {
  if (!hostTools.some((tool) => tool.toolName === call.toolName)) {
    throw new Error(`Unknown AI tool: ${call.toolName}`);
  }

  const descriptor = getInteractiveTool(call, hostTools);
  if (!descriptor) {
    throw new Error(
      `AI tool ${call.toolName} was declined by the host for call ${call.toolCallId}`,
    );
  }

  descriptor.parseInput(call.input);
  return descriptor;
};
