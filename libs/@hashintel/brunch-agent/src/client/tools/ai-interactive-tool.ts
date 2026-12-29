import type { ToolCallMessagePartProps } from "@assistant-ui/react";
import type { ComponentType } from "react";

/**
 * A runtime parser such as a Zod schema.
 */
export type PetrinautAiInteractiveToolParser<Value> = {
  parse: (value: unknown) => Value;
};

/**
 * Props supplied to a host's inline interactive-tool component: assistant-ui's
 * tool-call part props, with the input and output its parsers validated. The
 * call awaits the person until it has a `result`; `addResult` answers it, and
 * the chat ignores repeated answers to one call. A call that waits on an
 * approval carries it, answered with `respondToApproval`.
 */
export type PetrinautAiInteractiveToolWidgetProps<Input, Output> = Pick<
  ToolCallMessagePartProps<Record<string, unknown>, Output>,
  | "result"
  | "status"
  | "addResult"
  | "toolCallId"
  | "approval"
  | "respondToApproval"
> & {
  /** Validated input supplied by the AI tool call. */
  readonly args: Input;
};

/**
 * What a tool's `shouldHandle` reads of a call: its id, and the approval its
 * part carries while the call waits on one.
 */
export type InteractiveToolCallFacts = Pick<
  ToolCallMessagePartProps,
  "toolCallId" | "approval"
>;

/**
 * Definition of a host-owned dynamic AI tool rendered inline in Petrinaut's
 * chat panel.
 */
export type PetrinautAiInteractiveToolDefinition<Input, Output> = {
  /** Must match the dynamic tool name emitted by the host's AI transport. */
  toolName: string;
  /**
   * A card stands on its own in the reply, outside any work fold; a work tool
   * draws in its call's place inside the fold.
   */
  placement?: "work" | "card";
  /**
   * Set when this tool stands in for the built-in tool of the same name, such
   * as `applyAutoLayout`. A host tool that takes a built-in's name without it
   * is rejected, so a name clash can't replace a built-in by accident.
   */
  replacesBuiltIn?: boolean;
  /** Runtime contract for the tool-call input. */
  inputParser: PetrinautAiInteractiveToolParser<Input>;
  /** Runtime contract for the widget's submitted output. */
  outputParser: PetrinautAiInteractiveToolParser<Output>;
  /**
   * Render an interaction only for matching call identities. Defaults to all.
   * This runs during render without parsing the input; when it
   * depends on host state, rebuild `interactiveTools` as that state changes.
   *
   * Declining only suppresses the widget for tools the host executes itself
   * (`inBandBrowserTools`). A tool that `replacesBuiltIn` replaces the
   * built-in's widget too, so a call it declines runs straight away, as one
   * the built-in doesn't ask about would.
   * Any other registered tool is completed solely by its widget, so a
   * declined call fails rather than waiting for a result.
   */
  shouldHandle?: (call: InteractiveToolCallFacts) => boolean;
  /**
   * Optionally map text submitted through the assistant composer to this
   * tool's output. Petrinaut validates both the pending input and mapped
   * output before completing the tool call.
   */
  fromComposerText?: (params: { input: Input; text: string }) => Output;
  /** Inline component shown while awaiting input and after submission. */
  component: ComponentType<
    PetrinautAiInteractiveToolWidgetProps<Input, Output>
  >;
};

type ErasedInteractiveToolDefinition = {
  toolName: string;
  placement?: PetrinautAiInteractiveToolDefinition<
    unknown,
    unknown
  >["placement"];
  replacesBuiltIn?: boolean;
  parseInput: (value: unknown) => unknown;
  parseOutput: (value: unknown) => unknown;
  shouldHandle?: (call: InteractiveToolCallFacts) => boolean;
  fromComposerText?: (params: { input: unknown; text: string }) => unknown;
  component: ComponentType<
    PetrinautAiInteractiveToolWidgetProps<unknown, unknown>
  >;
};

const interactiveToolDefinition = Symbol("PetrinautAiInteractiveTool");

/**
 * Opaque, type-safe registration accepted by `BrunchPanelConfig["interactiveTools"]`.
 */
export type PetrinautAiInteractiveTool = {
  readonly toolName: string;
  readonly [interactiveToolDefinition]: ErasedInteractiveToolDefinition;
};

/**
 * Define a host-owned interactive AI tool while preserving the relationship
 * between its parsers and component props.
 */
export const definePetrinautAiInteractiveTool = <Input, Output>(
  definition: PetrinautAiInteractiveToolDefinition<Input, Output>,
): PetrinautAiInteractiveTool => {
  const fromComposerText = definition.fromComposerText;
  const shouldHandle = definition.shouldHandle;

  return {
    toolName: definition.toolName,
    [interactiveToolDefinition]: {
      toolName: definition.toolName,
      placement: definition.placement,
      replacesBuiltIn: definition.replacesBuiltIn,
      parseInput: (value) => definition.inputParser.parse(value),
      parseOutput: (value) => definition.outputParser.parse(value),
      shouldHandle,
      fromComposerText: fromComposerText
        ? ({ input, text }) =>
            definition.outputParser.parse(
              fromComposerText({
                input: definition.inputParser.parse(input),
                text,
              }),
            )
        : undefined,
      component: definition.component as ComponentType<
        PetrinautAiInteractiveToolWidgetProps<unknown, unknown>
      >,
    },
  };
};

/** @internal */
export const getPetrinautAiInteractiveToolDefinition = (
  tool: PetrinautAiInteractiveTool,
): ErasedInteractiveToolDefinition => tool[interactiveToolDefinition];
