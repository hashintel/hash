import {
  createExperimentToolName,
  getLatestNetDefinitionToolName,
  getNetCompilationErrorsToolName,
  petrinautAiMutationTools,
  readPetrinautDocToolName,
  type SelectionItem,
  setNetTitleToolName,
} from "@hashintel/petrinaut-core";

import { callInputAsAdmitted } from "../../../../client-tools/call-element-ids";
import {
  hashPetrinautPrimaryOperation,
  hashPetrinautTools,
  type HashPetrinautToolName,
  isHashPetrinautToolName,
} from "../../../../hash/petrinaut-tools";
import { userGuidePageUrl } from "../../docs/user-guide-url";
import { getInteractiveTool } from "../interactive-tools/registry";
import {
  type AiToolTarget,
  type AiToolSummary,
  type AiToolSummaryContext,
  summarizePetrinautAiToolCall,
} from "../tool-summaries";
import { BrunchToolList } from "./tool-list/brunch-tool-list";

import type { PetrinautAiInteractiveTool } from "../../ai-interactive-tool";
import type { PetrinautAiToolPresentationResolver } from "../../petrinaut";
import type { InteractiveToolDefinition } from "../interactive-tools/types";
import type { PetrinautAiMessage } from "../types";
import type { SimulateViewMode } from "@hashintel/petrinaut/react";

export type ToolTone = "danger" | "info" | "neutral" | "pending" | "success";

export type ToolRenderItem = {
  id: string;
  state: string;
  input?: unknown;
  output?: unknown;
  summary: AiToolSummary;
  hasConfiguredTitle: boolean;
  tone: ToolTone;
  toolName: string;
  notApplied: boolean;
  /** Its response failed before it returned, so it will not get a result. */
  noResult: boolean;
  stateLabel: string;
  /** Server-reported error message for tools whose state is `output-error`. */
  errorText?: string;
  /** Set when the tool requires an inline widget for human input. */
  interactive?: {
    definition: InteractiveToolDefinition<unknown, unknown>;
    input: unknown;
    submittedOutput?: unknown;
  };
};

type DefaultToolStateLabels = {
  readonly inputStreaming: string;
  readonly inputAvailable: string;
  readonly outputAvailable: string;
  readonly outputError: string;
};

export const defaultPetrinautAiToolStateLabels: DefaultToolStateLabels = {
  inputStreaming: "Preparing…",
  inputAvailable: "Running…",
  outputAvailable: "",
  outputError: "",
};

/** The state of a call its failed response left without a result. */
export const failedResponseToolStateLabel = "No result — response failed";

export type RenderableToolPart = PetrinautAiMessage["parts"][number] & {
  errorText?: unknown;
  input?: unknown;
  output?: unknown;
  state?: string;
  toolCallId?: string;
  toolName?: unknown;
  type: `tool-${string}` | "dynamic-tool";
};

export type OnInteractiveToolSubmit = (params: {
  toolCallId: string;
  toolName: string;
  output: unknown;
}) => void | PromiseLike<void>;

export const isToolPart = (
  part: PetrinautAiMessage["parts"][number],
): part is RenderableToolPart =>
  part.type === "dynamic-tool" || part.type.startsWith("tool-");

export const getToolName = (part: RenderableToolPart) =>
  part.type === "dynamic-tool" && typeof part.toolName === "string"
    ? part.toolName
    : part.type.replace(/^tool-/, "");

const hasInteractiveToolInput = (state: string): boolean =>
  state === "input-available" || state === "output-available";

const simulateViewModes = {
  scenarios: true,
  metrics: true,
  experiments: true,
} satisfies Record<SimulateViewMode, true>;

const isSimulateViewMode = (value: unknown): value is SimulateViewMode =>
  typeof value === "string" && Object.hasOwn(simulateViewModes, value);

const getAiToolTarget = (value: unknown): AiToolTarget | undefined => {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }

  const candidate = value as {
    id?: unknown;
    item?: unknown;
    itemId?: unknown;
    kind?: unknown;
    mode?: unknown;
    type?: unknown;
  };

  if (candidate.kind === "selection") {
    return { kind: "selection", item: candidate.item as SelectionItem };
  }

  if (candidate.kind === "simulateView" && isSimulateViewMode(candidate.mode)) {
    return {
      kind: "simulateView",
      mode: candidate.mode,
      itemId:
        typeof candidate.itemId === "string" ? candidate.itemId : undefined,
    };
  }

  if (typeof candidate.type === "string" && typeof candidate.id === "string") {
    return {
      kind: "selection",
      item: {
        type: candidate.type as SelectionItem["type"],
        id: candidate.id,
      },
    };
  }

  return undefined;
};

const isNotAppliedResult = (part: RenderableToolPart): boolean =>
  part.state === "output-available" &&
  typeof part.output === "object" &&
  part.output !== null &&
  "applied" in part.output &&
  part.output.applied === false;

/**
 * The tool a row presents as: for one of HASH's Petrinaut tools, the canonical
 * operation it runs (the first, for a merged update); otherwise itself.
 */
const presentedToolName = (toolName: string): string =>
  hashPetrinautPrimaryOperation(toolName) ?? toolName;

/** A canonical operation's name as a sentence, such as "Add place". */
const operationTitle = (operation: string): string =>
  operation
    .replace(/([A-Z])/gu, " $1")
    .toLowerCase()
    .replace(/^./u, (char) => char.toUpperCase());

/** A row for a call of one of HASH's Petrinaut tools before its input is complete. */
const hashPetrinautToolTitle = (toolName: HashPetrinautToolName): string =>
  operationTitle(hashPetrinautTools[toolName].operations[0]);

const experimentSummary = (input: unknown, output: unknown): AiToolSummary => {
  const name =
    typeof input === "object" &&
    input !== null &&
    typeof (input as { name?: unknown }).name === "string"
      ? (input as { name: string }).name
      : undefined;
  const label = name === undefined ? "experiment" : `experiment ${name}`;
  const result =
    typeof output === "object" && output !== null
      ? (output as { status?: unknown; message?: unknown })
      : undefined;
  const message =
    typeof result?.message === "string" ? result.message : undefined;
  switch (result?.status) {
    case "complete":
      return { title: `Ran ${label}`, detail: message };
    case "cancelled":
      return { title: `Cancelled ${label}`, detail: message };
    case "error":
      return { title: `Could not run ${label}`, detail: message };
    default:
      return { title: `Running ${label}` };
  }
};

/**
 * A call of one of HASH's Petrinaut tools, as the canonical calls it makes
 * present: one call's summary, or, for a merged update making several, their
 * titles together, as the page's output for it reads, in `context`'s wording.
 */
const summarizeHashPetrinautCall = (
  toolName: HashPetrinautToolName,
  part: RenderableToolPart,
  context: AiToolSummaryContext,
): AiToolSummary => {
  const operation = hashPetrinautTools[toolName].operations[0];
  if (operation === createExperimentToolName) {
    return experimentSummary(part.input, part.output);
  }
  if (operation === "applyAutoLayout") {
    return summarizePetrinautAiToolCall(
      { toolName: "applyAutoLayout", input: { askUserFirst: false } },
      context,
    );
  }
  try {
    const summaries = hashPetrinautTools[toolName]
      // As admitted: a short element ID the model wrote names the element
      // it resolved to, not an ID of its own.
      .parseCall(
        callInputAsAdmitted({
          toolCallId: part.toolCallId ?? "",
          toolName,
          input: part.input,
        }),
      )
      .calls.map((call) => summarizePetrinautAiToolCall(call, context));
    const [first] = summaries;
    if (first === undefined || summaries.length === 1) {
      return first ?? { title: hashPetrinautToolTitle(toolName) };
    }
    return {
      title: summaries.map(({ title }) => title).join("; "),
      target: summaries.find(({ target }) => target !== undefined)?.target,
    };
  } catch {
    return { title: hashPetrinautToolTitle(toolName) };
  }
};

export const getToolSummaryFromPart = (
  part: RenderableToolPart,
): AiToolSummary => {
  const partToolName = getToolName(part);
  const toolName = presentedToolName(partToolName);
  // Until a successful result exists, a row names the requested action: an
  // unanswered or failed call may or may not have run.
  const succeeded =
    part.state === "output-available" && !isNotAppliedResult(part);
  if (toolName === getLatestNetDefinitionToolName) {
    return {
      title: succeeded
        ? "Checked latest net definition"
        : "Check latest net definition",
    };
  }
  if (toolName === getNetCompilationErrorsToolName) {
    return {
      title: succeeded
        ? "Checked net compilation errors"
        : "Check net compilation errors",
    };
  }
  if (toolName === readPetrinautDocToolName) {
    const docName =
      typeof part.input === "object" &&
      part.input !== null &&
      typeof (part.input as { doc?: unknown }).doc === "string"
        ? (part.input as { doc: string }).doc
        : undefined;
    return {
      title: docName ? `Read user guide: ${docName}` : "Read user guide",
      // User-guide pages are published in the repo, so a doc tool row links
      // to the matching markdown page on GitHub.
      href: docName ? userGuidePageUrl(docName) : undefined,
    };
  }
  if (isNotAppliedResult(part)) {
    const output = part.output as { reason?: unknown };
    return {
      title: "Not applied",
      detail:
        typeof output.reason === "string"
          ? output.reason
          : "No change was applied.",
    };
  }

  const output = part.output;
  if (typeof output === "object" && output !== null) {
    const maybeSummary = output as {
      detail?: unknown;
      items?: unknown;
      title?: unknown;
      target?: unknown;
    };
    if (typeof maybeSummary.title === "string") {
      return {
        title: maybeSummary.title,
        detail:
          typeof maybeSummary.detail === "string"
            ? maybeSummary.detail
            : undefined,
        items: Array.isArray(maybeSummary.items)
          ? maybeSummary.items.filter(
              (item): item is string => typeof item === "string",
            )
          : undefined,
        target: getAiToolTarget(maybeSummary.target),
      };
    }
  }

  if (toolName === setNetTitleToolName) {
    const proposedTitle =
      typeof part.input === "object" &&
      part.input !== null &&
      typeof (part.input as { title?: unknown }).title === "string"
        ? (part.input as { title: string }).title
        : undefined;
    if (proposedTitle) {
      return {
        title: `${succeeded ? "Renamed" : "Rename"} net to "${proposedTitle}"`,
      };
    }
  }

  if (isHashPetrinautToolName(partToolName)) {
    return summarizeHashPetrinautCall(partToolName, part, {
      wording: succeeded ? "result" : "action",
    });
  }
  if (!(toolName in petrinautAiMutationTools)) {
    return { title: toolName };
  }
  try {
    return summarizePetrinautAiToolCall(
      {
        toolName: toolName as never,
        // As admitted: a short element ID the model wrote names the element
        // it resolved to, not an ID of its own.
        input: callInputAsAdmitted({
          toolCallId: part.toolCallId ?? "",
          toolName,
          input: part.input,
        }) as never,
      },
      { wording: succeeded ? "result" : "action" },
    );
  } catch {
    return { title: toolName };
  }
};

const getToolTone = ({
  state,
  summary,
  toolName,
  notApplied,
}: {
  state: string;
  summary: AiToolSummary;
  toolName: string;
  notApplied: boolean;
}): ToolTone => {
  if (state === "output-error") {
    return "danger";
  }
  if (notApplied) return "neutral";

  if (
    toolName === getLatestNetDefinitionToolName ||
    toolName === getNetCompilationErrorsToolName ||
    toolName === readPetrinautDocToolName
  ) {
    return "neutral";
  }

  if (
    toolName === "deleteItemsByIds" ||
    toolName.startsWith("remove") ||
    /^(Deleted|Removed)\b/u.test(summary.title)
  ) {
    return "danger";
  }

  return "success";
};

export const toToolRenderItem = (
  message: PetrinautAiMessage,
  part: RenderableToolPart,
  interactiveTools: readonly PetrinautAiInteractiveTool[] = [],
  resolveToolPresentation?: PetrinautAiToolPresentationResolver,
): ToolRenderItem => {
  const state = part.state ?? "input-available";
  const toolName = getToolName(part);
  // Neither an `error` chunk nor a failed settlement changes a tool part, so
  // only the message's durable failure says an unanswered call has ended.
  const noResult =
    message.metadata?.failed === true &&
    (state === "input-streaming" || state === "input-available");
  const defaultSummary: AiToolSummary =
    state === "input-streaming"
      ? {
          title: isHashPetrinautToolName(toolName)
            ? hashPetrinautToolTitle(toolName)
            : toolName,
        }
      : getToolSummaryFromPart(part);
  const notApplied = isNotAppliedResult(part);
  const errorText =
    state === "output-error" && typeof part.errorText === "string"
      ? part.errorText
      : undefined;
  const presentation = resolveToolPresentation?.({
    toolName,
    state:
      state === "output-error"
        ? "error"
        : state === "output-available"
          ? "success"
          : "pending",
    input: part.input,
    output: part.output,
    error: errorText,
  });
  const summary = presentation
    ? {
        ...defaultSummary,
        title: presentation.title,
        detail:
          state === "output-error"
            ? (errorText ?? presentation.detail ?? defaultSummary.detail)
            : (presentation.detail ??
              (presentation.items === undefined
                ? defaultSummary.detail
                : undefined)),
        items:
          presentation.items === undefined
            ? defaultSummary.items
            : [...presentation.items],
      }
    : defaultSummary;

  const id =
    typeof part.toolCallId === "string"
      ? part.toolCallId
      : `${message.id}-${part.type}`;
  const interactiveDefinition =
    hasInteractiveToolInput(state) && !noResult
      ? getInteractiveTool(
          { toolName, toolCallId: id, input: part.input },
          interactiveTools,
        )
      : undefined;
  const interactive = interactiveDefinition
    ? {
        definition: interactiveDefinition,
        input: part.input,
        submittedOutput: state === "output-available" ? part.output : undefined,
      }
    : undefined;

  return {
    id,
    state,
    input: part.input,
    output: part.output,
    summary,
    hasConfiguredTitle: presentation !== undefined,
    tone: noResult
      ? "neutral"
      : (presentation?.tone ??
        getToolTone({
          state,
          summary,
          toolName: presentedToolName(toolName),
          notApplied,
        })),
    toolName,
    notApplied,
    noResult,
    stateLabel: noResult
      ? failedResponseToolStateLabel
      : presentation !== undefined
        ? ""
        : state === "input-streaming"
          ? defaultPetrinautAiToolStateLabels.inputStreaming
          : state === "input-available"
            ? defaultPetrinautAiToolStateLabels.inputAvailable
            : state === "output-error"
              ? defaultPetrinautAiToolStateLabels.outputError
              : defaultPetrinautAiToolStateLabels.outputAvailable,
    errorText,
    interactive,
  };
};

export const AiAssistantToolList = ({
  onInteractiveToolSubmit,
  onSelectToolTarget,
  tools,
  active = false,
  stopped = false,
  producedCard = false,
  preserveOpen = false,
}: {
  onInteractiveToolSubmit?: OnInteractiveToolSubmit;
  onSelectToolTarget?: (target: AiToolTarget) => void;
  tools: ToolRenderItem[];
  stopped?: boolean;
  /** The options below shape the fold around the tools. */
  active?: boolean;
  producedCard?: boolean;
  preserveOpen?: boolean;
}) => (
  <BrunchToolList
    tools={tools}
    active={active}
    stopped={stopped}
    producedCard={producedCard}
    preserveOpen={preserveOpen}
    onInteractiveToolSubmit={onInteractiveToolSubmit}
    onSelectToolTarget={onSelectToolTarget}
  />
);
