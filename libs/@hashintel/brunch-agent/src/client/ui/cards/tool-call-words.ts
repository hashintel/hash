import {
  createExperimentToolName,
  getLatestNetDefinitionToolName,
  getNetCompilationErrorsToolName,
  petrinautAiMutationTools,
  readPetrinautDocToolName,
  type SelectionItem,
  setNetTitleToolName,
} from "@hashintel/petrinaut-core";

import {
  hashPetrinautPrimaryOperation,
  hashPetrinautTools,
  type HashPetrinautToolName,
  isHashPetrinautToolName,
} from "../../../contracts/hosts/hash/petrinaut-tools";
import {
  type AiToolTarget,
  type AiToolSummary,
  type AiToolSummaryContext,
  summarizePetrinautAiToolCall,
} from "../../hosts/petrinaut/tool-summaries";
import { isActive, isStopped } from "../chat/thread/thread-rules";
import { userGuidePageUrl } from "./user-guide-url";

import type { PetrinautAiToolPresentationResolver } from "../panel/petrinaut";
import type {
  ToolCallMessagePartProps,
  useToolArgsStatus,
} from "@assistant-ui/react";
import type { SimulateViewMode } from "@hashintel/petrinaut/react";

/**
 * What the chat's words read of a tool call: assistant-ui's part, and whether
 * its arguments are complete, as `useToolArgsStatus` says.
 */
export type ToolCallFacts<
  Args = Record<string, unknown>,
  Result = unknown,
> = Pick<
  ToolCallMessagePartProps<Args, Result>,
  | "toolName"
  | "toolCallId"
  | "args"
  | "result"
  | "isError"
  | "status"
  | "approval"
> &
  Pick<ReturnType<typeof useToolArgsStatus>, "argsStatus">;

type ToolTone = "danger" | "info" | "neutral" | "pending" | "success";

type ToolRenderItem = {
  summary: AiToolSummary;
  hasConfiguredTitle: boolean;
  tone: ToolTone;
  /** It has no result and its reply hasn't settled, so one may come. */
  inProgress: boolean;
  /** It has no result and its reply has settled, so none will come. */
  noResult: boolean;
  /** Its reply was stopped before it had a result. */
  cancelled: boolean;
  errored: boolean;
  succeeded: boolean;
  stateLabel: string;
  /** The error a failed call reports. */
  errorText?: string;
};

const toolStateLabels = {
  inputStreaming: "Preparing…",
  running: "Running…",
  cancelled: "Cancelled",
  denied: "Denied",
  noResult: "No result",
  failedResponse: "No result — response failed",
};

export type OnInteractiveToolSubmit = (params: {
  toolCallId: string;
  toolName: string;
  output: unknown;
}) => void | PromiseLike<void>;

/**
 * Where a call stands, read from its part: a result, an error, or neither;
 * without a result, whether its reply may still give it one; and whether the
 * person refused it.
 */
const callStateOf = ({
  result,
  isError,
  status,
  approval,
  argsStatus,
}: ToolCallFacts) => {
  const errored = isError === true;
  const answered = !errored && result !== undefined;
  const unanswered = !errored && result === undefined;
  const inProgress = unanswered && isActive(status);
  const cancelled = unanswered && isStopped(status);
  return {
    errored,
    output: answered ? result : undefined,
    inputStreaming: inProgress && argsStatus !== "complete",
    inProgress,
    cancelled,
    denied: approval?.approved === false,
    noResult: unanswered && !inProgress && !cancelled,
    responseFailed: unanswered && status.type === "incomplete" && !cancelled,
  };
};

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

const isNotAppliedResult = (output: unknown): boolean =>
  typeof output === "object" &&
  output !== null &&
  "applied" in output &&
  output.applied === false;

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
  { input, output }: { input: unknown; output: unknown },
  context: AiToolSummaryContext,
): AiToolSummary => {
  const operation = hashPetrinautTools[toolName].operations[0];
  if (operation === createExperimentToolName) {
    return experimentSummary(input, output);
  }
  if (operation === "applyAutoLayout") {
    return summarizePetrinautAiToolCall(
      { toolName: "applyAutoLayout", input: { askUserFirst: false } },
      context,
    );
  }
  try {
    const summaries = hashPetrinautTools[toolName]
      .parseCall(input)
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

const summaryOf = (
  partToolName: string,
  input: unknown,
  output: unknown,
): AiToolSummary => {
  const toolName = presentedToolName(partToolName);
  // Until a successful result exists, a row names the requested action: an
  // unanswered or failed call may or may not have run.
  const succeeded = output !== undefined && !isNotAppliedResult(output);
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
      typeof input === "object" &&
      input !== null &&
      typeof (input as { doc?: unknown }).doc === "string"
        ? (input as { doc: string }).doc
        : undefined;
    return {
      title: docName ? `Read user guide: ${docName}` : "Read user guide",
      // User-guide pages are published in the repo, so a doc tool row links
      // to the matching markdown page on GitHub.
      href: docName ? userGuidePageUrl(docName) : undefined,
    };
  }
  if (isNotAppliedResult(output)) {
    const { reason } = output as { reason?: unknown };
    return {
      title: "Not applied",
      detail: typeof reason === "string" ? reason : "No change was applied.",
    };
  }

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
      typeof input === "object" &&
      input !== null &&
      typeof (input as { title?: unknown }).title === "string"
        ? (input as { title: string }).title
        : undefined;
    if (proposedTitle) {
      return {
        title: `${succeeded ? "Renamed" : "Rename"} net to "${proposedTitle}"`,
      };
    }
  }

  if (isHashPetrinautToolName(partToolName)) {
    return summarizeHashPetrinautCall(
      partToolName,
      { input, output },
      {
        wording: succeeded ? "result" : "action",
      },
    );
  }
  if (!(toolName in petrinautAiMutationTools)) {
    return { title: toolName };
  }
  try {
    return summarizePetrinautAiToolCall(
      {
        toolName: toolName as never,
        input: input as never,
      },
      { wording: succeeded ? "result" : "action" },
    );
  } catch {
    return { title: toolName };
  }
};

const getToolTone = ({
  errored,
  summary,
  toolName,
  notApplied,
}: {
  errored: boolean;
  summary: AiToolSummary;
  toolName: string;
  notApplied: boolean;
}): ToolTone => {
  if (errored) {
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

/** A row's words for a call, read from its part. */
export const toToolRenderItem = (
  call: ToolCallFacts,
  {
    resolveToolPresentation,
  }: { resolveToolPresentation?: PetrinautAiToolPresentationResolver } = {},
): ToolRenderItem => {
  const { toolName, args: input, result } = call;
  const state = callStateOf(call);
  const { errored, output, noResult, cancelled } = state;
  const defaultSummary: AiToolSummary = state.inputStreaming
    ? {
        title: isHashPetrinautToolName(toolName)
          ? hashPetrinautToolTitle(toolName)
          : toolName,
      }
    : summaryOf(toolName, input, output);
  const notApplied = isNotAppliedResult(output);
  const errorText = errored && typeof result === "string" ? result : undefined;
  const presentation = resolveToolPresentation?.({
    toolName,
    state: errored ? "error" : output !== undefined ? "success" : "pending",
    input,
    output,
    error: errorText,
  });
  const summary = presentation
    ? {
        ...defaultSummary,
        title: presentation.title,
        detail: errored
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

  return {
    summary,
    hasConfiguredTitle: presentation !== undefined,
    tone: noResult
      ? "neutral"
      : (presentation?.tone ??
        getToolTone({
          errored,
          summary,
          toolName: presentedToolName(toolName),
          notApplied,
        })),
    inProgress: state.inProgress,
    noResult,
    cancelled,
    errored,
    succeeded: output !== undefined,
    stateLabel: state.denied
      ? toolStateLabels.denied
      : cancelled
        ? toolStateLabels.cancelled
        : noResult
          ? state.responseFailed
            ? toolStateLabels.failedResponse
            : toolStateLabels.noResult
          : presentation !== undefined || !state.inProgress
            ? ""
            : state.inputStreaming
              ? toolStateLabels.inputStreaming
              : toolStateLabels.running,
    errorText,
  };
};
