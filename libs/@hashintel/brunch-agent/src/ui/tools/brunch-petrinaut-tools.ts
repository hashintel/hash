import {
  browserToolEnvelopeOf,
  browserToolFacts,
  type ClientToolHistoryResult,
  type ClientToolResultMetadata,
  type NetReaderLevel,
  netReaderToolNames,
  netStructureOf,
  projectNetDefinition,
  parseNetReaderInput,
} from "@hashintel/brunch-agent";
import {
  describeImports,
  getLatestNetDefinitionToolName,
  getNetCompilationErrorsToolName,
  mutationActionInputSchemas,
  petrinautAiTools,
  resolvePetrinautHandleCapabilities,
  type ImportStates,
  type PetrinautDocHandle,
} from "@hashintel/petrinaut-core";

import { executePetrinautAiMutation } from "../chat/ai-assistant-panel";
import {
  type DocumentRevision,
  documentRevisionOf,
  type PositionedRevision,
  positionedRevisionOf,
} from "./shared/document-revision";

import type { PetrinautAiAutomaticTool } from "../chat/ai-automatic-tool";
import type { ReplayReadiness } from "../use-brunch-assistant/use-immutable-replay-baseline";
import type { FlueConversationState } from "@flue/sdk";

type RetainedCall = Pick<ClientToolHistoryResult, "toolName"> &
  Partial<Pick<ClientToolHistoryResult, "output">> & {
    readonly input: unknown;
    readonly metadata?: ClientToolResultMetadata;
  };
export interface CanonicalPetrinautReplay {
  readonly calls: ReadonlyMap<string, RetainedCall>;
}
type CanonicalPetrinautReplayReadiness =
  ReplayReadiness<CanonicalPetrinautReplay>;
export const EMPTY_CANONICAL_PETRINAUT_REPLAY: CanonicalPetrinautReplay = {
  calls: new Map(),
};

/** The immutable pre-admission history: an uncertain call remains attempted, never retried. */
export const issuedCanonicalCallsFromHistory = async ({
  snapshot,
}: {
  readonly snapshot: Pick<FlueConversationState, "messages">;
}): Promise<CanonicalPetrinautReplay> => {
  const calls = new Map<string, RetainedCall>();
  for (const message of snapshot.messages) {
    if (message.role !== "assistant" || message.purpose !== "assistant")
      continue;
    for (const part of message.parts) {
      if (
        part.type !== "dynamic-tool" ||
        !browserToolFacts(part.toolName).runsOnNet
      )
        continue;
      const recorded =
        part.state === "output-available" ? part.output : undefined;
      const output = browserToolEnvelopeOf(recorded)?.output;
      // The sidecar is taken from any recorded object, enveloped or not.
      const metadata =
        typeof recorded === "object" &&
        recorded !== null &&
        "metadata" in recorded
          ? (recorded.metadata as ClientToolResultMetadata)
          : undefined;
      calls.set(part.toolCallId, {
        toolName: part.toolName,
        input: part.input,
        ...(output === undefined ? {} : { output }),
        ...(metadata === undefined ? {} : { metadata }),
      });
    }
  }
  return { calls };
};

export interface CanonicalPetrinautHostToolsInput {
  readonly handle: PetrinautDocHandle;
  readonly readTitle: () => string;
  readonly replayReadiness: CanonicalPetrinautReplayReadiness;
}

const currentRevision = (
  handle: PetrinautDocHandle,
): DocumentRevision | undefined => {
  const definition = handle.doc();
  return definition === undefined ? undefined : documentRevisionOf(definition);
};

const currentPositionedRevision = (
  handle: PetrinautDocHandle,
): PositionedRevision | undefined => {
  const definition = handle.doc();
  return definition === undefined
    ? undefined
    : positionedRevisionOf(definition);
};

/**
 * The net as a read shows it: its title, its definition at `detail` (the
 * readers' projections, or all of it), the document's enabled extensions,
 * and the libraries it imports or is offered, where there are any.
 */
export const netReadOutput = ({
  handle,
  title,
  detail,
  imports,
}: {
  readonly handle: PetrinautDocHandle;
  readonly title: string;
  readonly detail: NetReaderLevel | "full";
  readonly imports: ImportStates;
}) => {
  const definition = handle.doc();
  if (!definition)
    throw new Error("The bound browser document is unavailable.");
  const copy = structuredClone(definition);
  return {
    title,
    definition: detail === "full" ? copy : projectNetDefinition(copy, detail),
    extensions: resolvePetrinautHandleCapabilities(handle.capabilities)
      .extensions,
    // Left out of a net that imports nothing and is offered nothing.
    ...(imports.size > 0 ? { imports: describeImports(imports) } : {}),
  };
};

/** Petrinaut executes canonical actions; the host records the content revision before each call, and after it when the call changed the document. */
export const createCanonicalPetrinautHostTools = (
  input: CanonicalPetrinautHostToolsInput,
) => {
  const before = new Map<string, DocumentRevision>();
  const positionedBefore = new Map<string, PositionedRevision>();
  const stampBefore = (toolCallId: string, handle: PetrinautDocHandle) => {
    const revision = currentRevision(handle);
    if (revision === undefined) before.delete(toolCallId);
    else before.set(toolCallId, revision);
    const positioned = currentPositionedRevision(handle);
    if (positioned === undefined) positionedBefore.delete(toolCallId);
    else positionedBefore.set(toolCallId, positioned);
  };
  /**
   * The net, positions included, as the model's last applied change in this
   * page session left it. Unset until the model changes the net here; replay
   * seeds nothing, since history records no positions.
   */
  let modelLeftNet: PositionedRevision | undefined;
  const toolNames = new Map<string, string>();
  const prepared = new Set<string>();
  const replay =
    input.replayReadiness.status === "ready"
      ? input.replayReadiness.replay.calls
      : new Map<string, RetainedCall>();
  const started = new Map<
    string,
    {
      readonly toolName: string;
      readonly input: unknown;
      readonly output: unknown;
    }
  >();
  const metadata = new Map<string, ClientToolResultMetadata>();
  /** The revision each settled Brunch change started from, keyed by the one it produced. */
  const producedFrom = new Map<string, string>();
  for (const call of replay.values()) {
    const { before: revisionBefore, after: revisionAfter } =
      call.metadata?.documentRevision ?? {};
    if (revisionBefore !== undefined && revisionAfter !== undefined)
      producedFrom.set(revisionAfter, revisionBefore);
  }
  const passthrough = { parse: (value: unknown) => value };

  const priorOutput = (
    toolCallId: string,
  ): { found: boolean; output?: unknown } => {
    const previous = replay.get(toolCallId) ?? started.get(toolCallId);
    if (previous === undefined) return { found: false };
    if (!("output" in previous))
      throw new Error(
        "This browser call was already attempted; it will not run again.",
      );
    if ("metadata" in previous && previous.metadata !== undefined)
      metadata.set(toolCallId, previous.metadata);
    return { found: true, output: previous.output };
  };

  const readNet = (
    toolName: string,
    detail: NetReaderLevel | "full",
    toolCallId: string,
    handle: PetrinautDocHandle,
    imports: ImportStates,
  ) => {
    const prior = priorOutput(toolCallId);
    if (prior.found) return prior.output;
    if (input.replayReadiness.status === "pending")
      throw new Error("Conversation history is not ready.");
    const output = netReadOutput({
      handle,
      title: input.readTitle(),
      detail,
      imports,
    });
    stampBefore(toolCallId, handle);
    toolNames.set(toolCallId, toolName);
    started.set(toolCallId, { toolName, input: {}, output });
    return output;
  };
  const readNetTool: PetrinautAiAutomaticTool = {
    toolName: getLatestNetDefinitionToolName,
    inputParser: petrinautAiTools[getLatestNetDefinitionToolName].inputSchema,
    outputParser: passthrough,
    execute: ({ toolCallId, handle, document }) =>
      readNet(
        getLatestNetDefinitionToolName,
        "full",
        toolCallId,
        handle,
        document.imports.get(),
      ),
  };
  const readerTools: PetrinautAiAutomaticTool[] = (
    Object.keys(netReaderToolNames) as NetReaderLevel[]
  ).map((level) => ({
    toolName: netReaderToolNames[level],
    inputParser: { parse: parseNetReaderInput },
    outputParser: passthrough,
    execute: ({ toolCallId, handle, document }) =>
      readNet(
        netReaderToolNames[level],
        level,
        toolCallId,
        handle,
        document.imports.get(),
      ),
  }));
  const diagnosticsTool: PetrinautAiAutomaticTool = {
    toolName: getNetCompilationErrorsToolName,
    inputParser: petrinautAiTools[getNetCompilationErrorsToolName].inputSchema,
    outputParser: passthrough,
    execute: async ({ toolCallId, readDiagnosticsContext }) => {
      const prior = priorOutput(toolCallId);
      if (prior.found) return prior.output;
      const output = await readDiagnosticsContext();
      started.set(toolCallId, {
        toolName: getNetCompilationErrorsToolName,
        input: {},
        output,
      });
      return output;
    },
  };
  const mutationTools: PetrinautAiAutomaticTool[] = (
    ["addPlace", "addTransition", "addArc"] as const
  ).map((toolName) => ({
    toolName,
    inputParser: mutationActionInputSchemas[toolName],
    outputParser: passthrough,
    execute: ({ toolCallId, input: rawInput, handle, edit }) => {
      const prior = priorOutput(toolCallId);
      if (prior.found) return prior.output;
      if (input.replayReadiness.status === "pending")
        throw new Error("Conversation history is not ready.");
      const parsed = mutationActionInputSchemas[toolName].parse(rawInput);
      const definition = () => {
        const current = handle.doc();
        if (!current)
          throw new Error("The bound browser document is unavailable.");
        return current;
      };
      stampBefore(toolCallId, handle);
      toolNames.set(toolCallId, toolName);
      const aiToolCall =
        toolName === "addPlace"
          ? ({
              toolName,
              input: mutationActionInputSchemas.addPlace.parse(rawInput),
            } as const)
          : toolName === "addTransition"
            ? ({
                toolName,
                input: mutationActionInputSchemas.addTransition.parse(rawInput),
              } as const)
            : {
                toolName: "addArc" as const,
                input: mutationActionInputSchemas.addArc.parse(rawInput),
              };
      const output = executePetrinautAiMutation({
        aiToolCall,
        getDefinition: definition,
        // Refused while the editor is read-only: the refusal is the output.
        edit,
      });
      started.set(toolCallId, { toolName, input: parsed, output });
      return output;
    },
  }));
  return {
    tools: [readNetTool, ...readerTools, diagnosticsTool, ...mutationTools],
    /**
     * Whether the document has moved since `expected` only through settled
     * Brunch changes. A hand edit, or a change whose revisions were never
     * recorded, breaks the chain.
     */
    acceptsRevision: (expected: string): boolean => {
      const visited = new Set<string>();
      let revision: string | undefined = currentRevision(input.handle);
      while (revision !== undefined && !visited.has(revision)) {
        if (revision === expected) return true;
        visited.add(revision);
        revision = producedFrom.get(revision);
      }
      return false;
    },
    /**
     * Whether the net, node positions included, is exactly as the model's
     * last applied change in this page session left it. False before the
     * model has changed it here, and after anyone else has.
     */
    netIsAsModelLeftIt: (): boolean =>
      modelLeftNet !== undefined &&
      currentPositionedRevision(input.handle) === modelLeftNet,
    /**
     * Forgets the model's last change, so the net counts as not as the model
     * left it until the model's next applied change to it.
     */
    forgetModelChange: (): void => {
      modelLeftNet = undefined;
    },
    mapClientToolInput: ({
      input: rawInput,
      toolCallId,
      toolName,
    }: {
      readonly input: unknown;
      readonly toolCallId: string;
      readonly toolName: string;
    }) => {
      const prior = priorOutput(toolCallId);
      if (
        prior.found &&
        toolName !== getLatestNetDefinitionToolName &&
        toolName !== "addPlace" &&
        toolName !== "addTransition" &&
        toolName !== "addArc"
      )
        throw new Error(
          "This browser call was already recorded; it will not run again.",
        );
      if (input.replayReadiness.status === "pending")
        throw new Error("Conversation history is not ready.");
      if (prepared.has(toolCallId))
        throw new Error(
          "This browser call was already attempted; it will not run again.",
        );
      prepared.add(toolCallId);
      toolNames.set(toolCallId, toolName);
      stampBefore(toolCallId, input.handle);
      return rawInput;
    },
    clientToolResultMetadataFor: (
      toolCallId: string,
      _output?: unknown,
    ): ClientToolResultMetadata | undefined => {
      const existing = metadata.get(toolCallId);
      if (existing) return existing;
      const toolName = toolNames.get(toolCallId);
      // A call whose tool was never recorded counts as a possible change.
      const recorded =
        toolName === undefined
          ? "change"
          : browserToolFacts(toolName).documentRevision;
      if (recorded === "none") return undefined;
      const revisionBefore = before.get(toolCallId);
      const revisionAfter = currentRevision(input.handle);
      const changed =
        revisionBefore !== undefined &&
        revisionAfter !== undefined &&
        revisionBefore !== revisionAfter &&
        recorded === "change";
      if (changed) producedFrom.set(revisionAfter, revisionBefore);
      // An auto layout moves only positions, which the revision leaves out.
      const positionedAfter = currentPositionedRevision(input.handle);
      const positionedFrom = positionedBefore.get(toolCallId);
      if (
        recorded === "change" &&
        positionedFrom !== undefined &&
        positionedAfter !== undefined &&
        positionedFrom !== positionedAfter
      )
        modelLeftNet = positionedAfter;
      const definition = changed ? input.handle.doc() : undefined;
      const result: ClientToolResultMetadata = {
        documentRevision: {
          ...(revisionBefore === undefined ? {} : { before: revisionBefore }),
          ...(changed ? { after: revisionAfter } : {}),
        },
        ...(definition
          ? {
              readBack: netStructureOf(structuredClone(definition)),
            }
          : {}),
      };
      metadata.set(toolCallId, result);
      return result;
    },
  };
};
