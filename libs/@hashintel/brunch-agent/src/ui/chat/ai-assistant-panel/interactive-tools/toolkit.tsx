import {
  type AddToolResultOptions,
  type ToolCallMessagePartProps,
  type ToolDefinition,
  type Toolkit,
} from "@assistant-ui/react";
import { getPartialJsonObjectMeta } from "assistant-stream/utils";
import { createContext, type RefObject, use, useMemo, useRef } from "react";

import { getPetrinautAiInteractiveToolDefinition } from "../../ai-interactive-tool";
import { isActive } from "../../thread/thread-rules";
import { FoldTriggerContext } from "../../thread/work";
import { ToolCallRow } from "../ai-assistant-contents/tool-call-row";
import { getInteractiveTool, interactiveTools } from "./registry";

import type {
  PetrinautAiInteractiveTool,
  PetrinautAiInteractiveToolDefinition,
} from "../../ai-interactive-tool";
import type { OnInteractiveToolSubmit } from "../ai-assistant-contents/tool-call-words";

const noHostTools: readonly PetrinautAiInteractiveTool[] = [];
const noEntries: Toolkit = {};

/** The host's interactive tools, read by their calls' toolkit entries as they draw. */
export const InteractiveToolsContext =
  createContext<readonly PetrinautAiInteractiveTool[]>(noHostTools);

/**
 * Focuses a fold's trigger without scrolling the thread to it. Its element is
 * read here, at the call, so a callback that only passes the ref object on
 * never depends on the element.
 */
const focusTrigger = (
  trigger: RefObject<HTMLButtonElement | null> | undefined,
) => {
  trigger?.current?.focus({ preventScroll: true });
};

/** A value as a tool's parser reads it, or `undefined` when it does not parse. */
const parsedBy = (parse: (raw: unknown) => unknown, raw: unknown) => {
  try {
    return { value: parse(raw) };
  } catch {
    return undefined;
  }
};

/**
 * A call of an interactive tool: its host's component while the call is one
 * the tool handles and the person can still answer, else the ordinary row. A
 * work tool's call left without a result in a settled reply can't be answered;
 * a card's call prepares in place. A call whose input or result its tool's
 * parsers reject draws as the ordinary row too. When a component the person
 * answered on this page goes, focus it held, or lost, returns to its fold's
 * trigger. A result added to a call that already has one is dropped.
 */
const InteractiveToolCall = (
  part: ToolCallMessagePartProps<Record<string, unknown>, unknown>,
) => {
  const hostTools = use(InteractiveToolsContext);
  const foldTrigger = use(FoldTriggerContext);
  const answeredHere = useRef(false);
  // A ref's cleanup runs before React removes the frame, while it still holds
  // the focus its component had. The callback reads only the trigger's ref
  // object, which keeps its identity, so the compiler keeps the callback too
  // and React runs the cleanup only when the frame goes.
  const frame = (node: HTMLDivElement) => () => {
    const focused = document.activeElement;
    if (
      answeredHere.current &&
      (focused === null || focused === document.body || node.contains(focused))
    ) {
      focusTrigger(foldTrigger);
    }
  };
  const { toolName, toolCallId, args, result, status, isError } = part;
  const unanswerable =
    isError === true || (result === undefined && status.type === "incomplete");
  // A call reaches its tool's parser only once its args carry the marker the
  // thread sets when the input is available. A part can stop running before
  // its input is all there, for example while a pending approval holds the
  // reply.
  const found =
    getPartialJsonObjectMeta(args)?.state === "complete" && !unanswerable
      ? getInteractiveTool(
          { toolName, toolCallId, input: args, approval: part.approval },
          hostTools,
        )
      : undefined;
  const definition =
    found?.placement === "card" || result !== undefined || isActive(status)
      ? found
      : undefined;
  const input =
    definition === undefined
      ? undefined
      : parsedBy(definition.parseInput, args);
  const output =
    definition === undefined || result === undefined
      ? { value: undefined }
      : parsedBy(definition.parseOutput, result);
  if (definition === undefined || input === undefined || output === undefined) {
    return <ToolCallRow {...part} />;
  }
  const { Widget } = definition;
  return (
    <div data-tool-call-id={toolCallId} ref={frame}>
      <Widget
        args={input.value}
        result={output.value}
        status={status}
        addResult={(answer) => {
          // A call that has its result, as one in loaded history, is settled:
          // a widget that leaves its submit enabled answers nothing again.
          if (result !== undefined) return;
          answeredHere.current = true;
          part.addResult(answer);
        }}
        toolCallId={toolCallId}
        approval={part.approval}
        respondToApproval={async (response) => {
          answeredHere.current = true;
          try {
            await part.respondToApproval(response);
          } catch (error) {
            answeredHere.current = false;
            throw error;
          }
        }}
      />
    </div>
  );
};

/**
 * An interactive tool as a toolkit entry. It only draws its calls: Brunch's
 * server and the host run the tool, so the entry describes nothing to a model.
 * A card stands on its own in the reply; a work tool draws in its call's
 * place inside the work fold.
 */
const toolkitEntryOf = ({
  placement,
}: Pick<
  PetrinautAiInteractiveToolDefinition<unknown, unknown>,
  "placement"
>): ToolDefinition => ({
  type: "backend",
  render: InteractiveToolCall,
  ...(placement === "card" ? { display: "standalone" as const } : {}),
});

/**
 * The toolkit for the host's interactive tools and the chat's own. Its
 * identity follows the tools' names and placements, since a new toolkit
 * registers every entry again; the entries read the current definitions as
 * they draw.
 */
export const useInteractiveToolkit = (
  hostTools: readonly PetrinautAiInteractiveTool[],
  entries: Toolkit = noEntries,
): Toolkit => {
  const placements = [
    ...Object.values(interactiveTools).map(({ toolName, placement }) => ({
      toolName,
      placement,
    })),
    ...hostTools.map((tool) => {
      const { toolName, placement } =
        getPetrinautAiInteractiveToolDefinition(tool);
      return { toolName, placement };
    }),
  ];
  const key = JSON.stringify(placements);
  return useMemo(
    () => ({
      ...Object.fromEntries(
        (JSON.parse(key) as typeof placements).map(
          ({ toolName, placement }) => [
            toolName,
            toolkitEntryOf({ placement }),
          ],
        ),
      ),
      ...entries,
    }),
    [key, entries],
  );
};

/**
 * The output parser of the interactive tool with this name, if there is one:
 * the host's tool, which draws the call when it replaces a built-in, else the
 * built-in.
 */
const parseOutputOf = (
  toolName: string,
  hostTools: readonly PetrinautAiInteractiveTool[],
) => {
  const hostTool = hostTools.find((tool) => tool.toolName === toolName);
  return hostTool === undefined
    ? interactiveTools[toolName]?.parseOutput
    : getPetrinautAiInteractiveToolDefinition(hostTool).parseOutput;
};

/**
 * Takes a result a tool's component adds and submits it once, validated by
 * the tool's output parser: an answer to a call already answered, or one
 * still being submitted, is ignored. A call is one call id in one message,
 * since a later turn may issue its own call under an id used before. A
 * submission the host rejects can be made again. With no host to submit to,
 * every result is rejected.
 */
export const useInteractiveToolResults = (
  hostTools: readonly PetrinautAiInteractiveTool[],
  submit: OnInteractiveToolSubmit | undefined,
) => {
  const answered = useRef(new Set<string>());
  return async ({
    messageId,
    toolCallId,
    toolName,
    result,
  }: AddToolResultOptions) => {
    if (submit === undefined) {
      throw new Error("Interactive tool submission is unavailable.");
    }
    const call = JSON.stringify([messageId, toolCallId]);
    if (answered.current.has(call)) return;
    const parseOutput = parseOutputOf(toolName, hostTools);
    const output = parseOutput === undefined ? result : parseOutput(result);
    answered.current.add(call);
    try {
      await submit({ toolCallId, toolName, output });
    } catch (error) {
      answered.current.delete(call);
      throw error;
    }
  };
};
