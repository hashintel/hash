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
  type SDCPN,
} from "@hashintel/petrinaut-core";

import { executePetrinautAiMutation } from "./apply-petrinaut-ai-mutation";
import {
  type DocumentRevision,
  documentRevisionOf,
  type WholeNetRevision,
  wholeNetRevisionOf,
} from "./document-revision";
import { summarizeApplyAutoLayout } from "./tool-summaries";

import type { HostToolResultMetadata } from "../../../contracts/hosts/petrinaut/browser-metadata";
import type { PetrinautAiAutomaticTool } from "../../tools/ai-automatic-tool";
import type { FlueConversationState } from "@flue/sdk";

type RetainedCall = Pick<ClientToolHistoryResult, "toolName"> &
  Partial<Pick<ClientToolHistoryResult, "output">> & {
    readonly input: unknown;
    readonly metadata?: ClientToolResultMetadata;
  };
/**
 * A replay derived from the first authoritative history of one binding:
 * `pending` until that history is captured and verified, which fails closed.
 */
export type ReplayReadiness<Replay> =
  | { readonly status: "pending" }
  | { readonly status: "ready"; readonly replay: Replay };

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

const currentWholeNetRevision = (
  handle: PetrinautDocHandle,
): WholeNetRevision | undefined => {
  const definition = handle.doc();
  return definition === undefined ? undefined : wholeNetRevisionOf(definition);
};

/**
 * Whether the net has nothing an auto layout would move: no place, transition
 * or component instance at its root or in any of its components. Types,
 * parameters and equations hold no position, so they don't count.
 */
const hasNoNodes = (definition: SDCPN): boolean =>
  [definition, ...(definition.components ?? [])].every(
    (net) =>
      net.places.length === 0 &&
      net.transitions.length === 0 &&
      (net.componentInstances ?? []).length === 0,
  );

/** What an auto layout that moved nothing reports, as the panel words it. */
const layoutHadNoEffectTitle = summarizeApplyAutoLayout({
  commitCount: 0,
}).title;

/**
 * Whether a call's output says it changed nothing itself: a refusal, or an
 * auto layout that found every node already in place.
 */
const outputChangedNothing = (toolName: string, output: unknown): boolean =>
  typeof output === "object" &&
  output !== null &&
  (("applied" in output && output.applied === false) ||
    (toolName === "applyAutoLayout" &&
      "title" in output &&
      output.title === layoutHadNoEffectTitle));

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
  const wholeNetBefore = new Map<string, WholeNetRevision>();
  const stampBefore = (toolCallId: string, handle: PetrinautDocHandle) => {
    const revision = currentRevision(handle);
    if (revision === undefined) before.delete(toolCallId);
    else before.set(toolCallId, revision);
    const whole = currentWholeNetRevision(handle);
    if (whole === undefined) wholeNetBefore.delete(toolCallId);
    else wholeNetBefore.set(toolCallId, whole);
  };
  /**
   * The whole net, positions and descriptions included, as the model's last
   * applied change left it, while the model has built it from empty in this
   * page session with nothing else changing it in between. Unset otherwise; replay seeds nothing, since
   * history records no positions.
   */
  let modelBuiltNet: WholeNetRevision | undefined;
  /** Whether the net had no nodes when each prepared call started. */
  const emptyBefore = new Map<string, boolean>();
  /**
   * The document's changes while a prepared call runs, as whole-net revisions,
   * so the call's own commit can be told from anyone else's. One call at a
   * time changes the net, so a new one stops any watch left by a call that
   * failed before it reported.
   */
  let watch:
    | {
        readonly toolCallId: string;
        readonly changes: WholeNetRevision[];
        readonly stop: () => void;
      }
    | undefined;
  const stopWatch = (toolCallId?: string) => {
    if (watch === undefined) return undefined;
    if (toolCallId !== undefined && watch.toolCallId !== toolCallId)
      return undefined;
    const { changes, stop } = watch;
    stop();
    watch = undefined;
    return changes;
  };
  const watchChanges = (toolCallId: string, handle: PetrinautDocHandle) => {
    stopWatch();
    const changes: WholeNetRevision[] = [];
    const stop = handle.subscribe(({ next }) => {
      changes.push(wholeNetRevisionOf(next));
    });
    watch = { toolCallId, changes, stop };
  };
  /**
   * Extends the model's chain with a call it changed the net with, or ends it.
   * `changes` are the document's changes while the call ran; the model's own
   * commit is the first, and only, one when its output says it changed
   * something. Any other change is someone else's.
   */
  const recordModelChange = ({
    toolCallId,
    toolName,
    output,
    changes,
  }: {
    readonly toolCallId: string;
    readonly toolName: string | undefined;
    readonly output: unknown;
    readonly changes: readonly WholeNetRevision[] | undefined;
  }) => {
    const from = wholeNetBefore.get(toolCallId);
    // Never started on the net (declined, or replayed): nothing to record.
    if (from === undefined) return;
    if (changes === undefined) {
      // Unwatched: nothing can tell its change from anyone else's.
      if (currentWholeNetRevision(input.handle) !== from)
        modelBuiltNet = undefined;
      return;
    }
    const ownChanges =
      toolName !== undefined && outputChangedNothing(toolName, output) ? 0 : 1;
    if (changes.length > ownChanges) {
      modelBuiltNet = undefined;
      return;
    }
    const [committed] = changes;
    if (committed === undefined) return;
    const continuesChain =
      emptyBefore.get(toolCallId) === true ||
      (modelBuiltNet !== undefined && from === modelBuiltNet);
    modelBuiltNet = continuesChain ? committed : undefined;
  };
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
     * Whether the model built the net from empty in this page session and it
     * is, positions, descriptions and appearance included, exactly as the model's last applied change
     * left it. False until the model starts a net from empty here, and while
     * anything else's change stands; an undo or redo that brings the net back
     * to exactly the model's makes it true again. A model change on top of
     * someone else's change ends it for good, until the model builds from
     * empty again.
     */
    netIsAsModelBuiltIt: (): boolean =>
      modelBuiltNet !== undefined &&
      currentWholeNetRevision(input.handle) === modelBuiltNet,
    /**
     * Forgets the model's changes, so the net counts as not built by the
     * model until it builds one from empty again.
     */
    forgetModelChange: (): void => {
      modelBuiltNet = undefined;
    },
    /**
     * Drops what was kept for a call once it has settled, so nothing piles up
     * over a long session: its revisions, and its watch on the document when
     * it failed or stopped before reporting. Its recorded result stays.
     */
    forgetCall: (toolCallId: string): void => {
      stopWatch(toolCallId);
      before.delete(toolCallId);
      wholeNetBefore.delete(toolCallId);
      emptyBefore.delete(toolCallId);
    },
    /** Stops watching the document, once these tools are replaced. */
    dispose: (): void => {
      stopWatch();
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
      const definition = input.handle.doc();
      emptyBefore.set(
        toolCallId,
        definition !== undefined && hasNoNodes(definition),
      );
      if (browserToolFacts(toolName).documentRevision === "change")
        watchChanges(toolCallId, input.handle);
      return rawInput;
    },
    /**
     * Builds the metadata of call `toolCallId`'s result, once: a later build
     * returns the first. `handedFields`, which the call's tool handed its
     * result, sit beside the revision fields, which replace any they name.
     */
    clientToolResultMetadataFor: (
      toolCallId: string,
      output?: unknown,
      handedFields: HostToolResultMetadata = {},
    ): ClientToolResultMetadata | undefined => {
      // The document as this call's own change committed it, before any
      // later render wait let someone else's change in.
      const changes = stopWatch(toolCallId);
      const existing = metadata.get(toolCallId);
      if (existing) return existing;
      // A handed `readBack` is dropped: the builder writes its own when the
      // call changed the document. Its `documentRevision` replaces a handed one.
      const { readBack: _readBack, ...handed } = handedFields;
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
      if (recorded === "change")
        recordModelChange({ toolCallId, toolName, output, changes });
      const definition = changed ? input.handle.doc() : undefined;
      const result: ClientToolResultMetadata = {
        ...handed,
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
