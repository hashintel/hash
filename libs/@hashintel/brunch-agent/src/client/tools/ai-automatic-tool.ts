import type { HostToolResultMetadata } from "../../contracts/hosts/petrinaut/browser-metadata";
import type { PetrinautDocHandle } from "@hashintel/petrinaut-core";
import type {
  PluginDocument,
  PluginEdits,
  PluginExperiments,
} from "@hashintel/petrinaut/ui/plugin";

/**
 * Runtime parser used at a host-owned automatic dynamic-tool boundary.
 */
export type PetrinautAiAutomaticToolParser<Value> = {
  parse: (value: unknown) => Value;
};

/**
 * Capability passed to a host automatic tool: the plugin's refusal-aware
 * document and experiments, the document handle the host bound the assistant
 * to, and the diagnostics the built-in tools read. Raw mutations, commands and
 * viewport framing are not part of the plugin API, so they are not offered
 * here.
 */
export type PetrinautAiAutomaticToolExecuteParams<Input = unknown> = {
  input: Input;
  /** Refused while the editor is read-only; never pass as `PetrinautMutations`. */
  edit: PluginEdits;
  /** The plugin's document: the net and its title, read and changed, refused while read-only. */
  document: PluginDocument;
  /** The plugin's experiments: run one on a snapshot of the net. */
  experiments: PluginExperiments;
  /** The host's bound document handle, from `PetrinautAiAssistant.documentHandle`. */
  handle: PetrinautDocHandle;
  /**
   * The editor's current TypeScript diagnostics formatted for the model, as
   * the built-in compilation read reports them. Waits, within a bound, for
   * diagnostics to catch up with the latest tool-applied change and reports
   * them as pending instead of describing an earlier version.
   */
  readDiagnosticsContext: () => Promise<string>;
  toolCallId: string;
  signal: AbortSignal;
  /**
   * Hands `fields` to this call's result metadata, which the model never
   * reads. A later call replaces the fields an earlier one handed. They are
   * dropped if the call is stopped.
   */
  handResultMetadata: (fields: HostToolResultMetadata) => void;
};

/**
 * A host-owned dynamic tool that executes without an inline user interaction.
 */
export type PetrinautAiAutomaticTool = {
  /** Must match the dynamic tool name emitted by the host's AI transport. */
  toolName: string;
  /** Whether this implementation detail appears in the transcript. Defaults to visible. */
  visibility?: "visible" | "hidden";
  inputParser: PetrinautAiAutomaticToolParser<unknown>;
  outputParser: PetrinautAiAutomaticToolParser<unknown>;
  /** Execute once; Petrinaut owns validated output insertion and continuation. */
  execute: (params: PetrinautAiAutomaticToolExecuteParams) => unknown;
};

/**
 * Infer the author's input and output from their parsers. The registry-facing
 * executor still accepts unknown: it parses before calling the typed executor.
 * Its input parser is therefore a passthrough, so the panel never parses twice.
 * Output parsing remains with the panel, after awaiting execution.
 */
export const definePetrinautAiAutomaticTool = <Input, Output>(
  definition: Omit<
    PetrinautAiAutomaticTool,
    "execute" | "inputParser" | "outputParser"
  > & {
    inputParser: PetrinautAiAutomaticToolParser<Input>;
    outputParser: PetrinautAiAutomaticToolParser<Output>;
    execute: (
      params: PetrinautAiAutomaticToolExecuteParams<NoInfer<Input>>,
    ) => NoInfer<Output> | Promise<NoInfer<Output>>;
  },
): PetrinautAiAutomaticTool => ({
  toolName: definition.toolName,
  ...(definition.visibility === undefined
    ? {}
    : { visibility: definition.visibility }),
  inputParser: { parse: (value) => value },
  outputParser: definition.outputParser,
  execute: (params) =>
    definition.execute({
      input: definition.inputParser.parse(params.input),
      get edit() {
        return params.edit;
      },
      get handle() {
        return params.handle;
      },
      get document() {
        return params.document;
      },
      get experiments() {
        return params.experiments;
      },
      readDiagnosticsContext: params.readDiagnosticsContext,
      toolCallId: params.toolCallId,
      signal: params.signal,
      handResultMetadata: params.handResultMetadata,
    }),
});
