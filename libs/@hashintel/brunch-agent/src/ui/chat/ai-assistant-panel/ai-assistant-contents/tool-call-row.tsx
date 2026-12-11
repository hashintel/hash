import { Collapsible } from "@ark-ui/react/collapsible";
import {
  useToolArgsStatus,
  type ToolCallMessagePartProps,
} from "@assistant-ui/react";
import { createContext, use } from "react";

import { Icon } from "@hashintel/ds-components";
import { css, cva } from "@hashintel/ds-helpers/css";

import { collapsibleContentStyle, useElapsedTime } from "../../thread";
import {
  toolDetailStyle,
  toolItemCollapsibleStyle,
  toolSubItemListStyle,
  toolSubItemStyle,
  toolTextStyle,
} from "./tool-call-row-styles";
import { toToolRenderItem, type RenderableToolPart } from "./tool-call-words";

import type { PetrinautAiToolPresentationResolver } from "../../petrinaut";
import type { AiToolTarget } from "../tool-summaries";

/** What the panel hands every tool-call row. */
export type ToolCallRowSettings = {
  readonly resolveToolPresentation?: PetrinautAiToolPresentationResolver;
  readonly onSelectToolTarget?: (target: AiToolTarget) => void;
};

export const ToolCallRowSettingsContext = createContext<ToolCallRowSettings>(
  {},
);

const statusDotStyle = css({
  width: "[6px]",
  height: "[6px]",
  borderRadius: "full",
  flexShrink: 0,
  backgroundColor: "yellow.s90",
  '&[data-tool-status="ok"]': { backgroundColor: "green.s90" },
  '&[data-tool-status="error"]': { backgroundColor: "red.s90" },
  '&[data-tool-status="cancelled"], &[data-tool-status="no-result"]': {
    backgroundColor: "neutral.s80",
    height: "[2px]",
  },
});

const toolRowStyle = cva({
  base: {
    display: "flex",
    alignItems: "center",
    gap: "2",
    width: "full",
    minHeight: "8",
    paddingX: "2",
    paddingY: "[5px]",
    border: "none",
    borderRadius: "md",
    backgroundColor: "[transparent]",
    color: "neutral.s90",
    fontSize: "xs",
    fontWeight: "medium",
    textAlign: "left",
    cursor: "default",
    _enabled: { cursor: "pointer" },
    _hover: { backgroundColor: "neutral.a20" },
    "& svg[data-chevron]": {
      marginLeft: "auto",
      transition: "[transform 150ms ease-out]",
    },
    "&[data-state=closed] svg[data-chevron]": {
      transform: "[rotate(90deg)]",
    },
    "&[data-state=open] svg[data-chevron]": {
      transform: "[rotate(180deg)]",
    },
  },
  variants: {
    tone: {
      danger: { color: "red.s100" },
      info: { color: "neutral.s100" },
      neutral: { color: "neutral.s90" },
      pending: { color: "neutral.s90" },
      success: { color: "neutral.s90" },
    },
  },
});

const toolPayloadStyle = css({
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
});

type RowStatus = "ok" | "error" | "pending" | "cancelled" | "no-result";

const rowStatusLabels: Record<RowStatus, string> = {
  ok: "Complete",
  error: "Error",
  pending: "Pending",
  cancelled: "Cancelled",
  "no-result": "No result",
};

/**
 * The AI SDK state a call's part stands in, read from assistant-ui's part:
 * whether it has failed or has a result, and else whether its input is
 * complete.
 */
const sdkStateOf = (
  part: Pick<ToolCallMessagePartProps, "isError" | "result">,
  argsComplete: boolean,
) =>
  part.isError === true
    ? "output-error"
    : part.result !== undefined
      ? "output-available"
      : argsComplete
        ? "input-available"
        : "input-streaming";

/**
 * A tool call without a UI of its own, in the domain's words: its title and
 * summary, a status dot, and on demand its arguments and result. Selecting
 * it selects the call's target in the editor, when it names one.
 */
export const ToolCallRow = (
  part: ToolCallMessagePartProps<Record<string, unknown>, unknown>,
) => {
  const { resolveToolPresentation, onSelectToolTarget } = use(
    ToolCallRowSettingsContext,
  );
  const { argsStatus } = useToolArgsStatus();
  const { status, result, isError, toolCallId, toolName, args } = part;
  const ended = status.type === "incomplete" && result === undefined;
  const cancelled = ended && status.reason === "cancelled";
  const state = sdkStateOf(part, argsStatus === "complete");
  const tool = toToolRenderItem(
    {
      type: "dynamic-tool",
      toolName,
      toolCallId,
      state,
      input: args,
      output: isError === true ? undefined : result,
      errorText: isError === true ? String(result) : undefined,
    } as RenderableToolPart,
    { responseFailed: ended && !cancelled, resolveToolPresentation },
  );
  const inProgress =
    (state === "input-streaming" || state === "input-available") &&
    !tool.noResult &&
    !cancelled;
  const duration = useElapsedTime(status.type === "running");
  const errored = state === "output-error";
  const rowStatus: RowStatus = cancelled
    ? "cancelled"
    : tool.noResult
      ? "no-result"
      : errored
        ? "error"
        : state === "output-available"
          ? "ok"
          : "pending";
  const stateLabel = cancelled ? "Cancelled" : tool.stateLabel || undefined;
  const { target, href, items = [] } = tool.summary;
  const title =
    errored && !tool.hasConfiguredTitle
      ? (tool.errorText ?? "Tool failed")
      : tool.summary.title;

  return (
    <Collapsible.Root className={toolItemCollapsibleStyle} defaultOpen={false}>
      <Collapsible.Trigger asChild>
        <button
          type="button"
          className={toolRowStyle({ tone: tool.tone })}
          data-tone={tool.tone}
          aria-busy={inProgress || undefined}
          onClick={() => {
            if (target) onSelectToolTarget?.(target);
          }}
        >
          <span
            className={statusDotStyle}
            data-tool-status={rowStatus}
            aria-label={rowStatusLabels[rowStatus]}
          />
          <span className={toolTextStyle}>
            <span>{title}</span>
            {errored && !tool.hasConfiguredTitle ? (
              <span className={toolDetailStyle} data-testid="tool-detail">
                {toolName}
              </span>
            ) : tool.summary.detail ? (
              <span className={toolDetailStyle} data-testid="tool-detail">
                {tool.summary.detail}
              </span>
            ) : null}
            {stateLabel && (
              <span className={toolDetailStyle}>{stateLabel}</span>
            )}
          </span>
          <span
            className={toolDetailStyle}
            title={duration === undefined ? "Duration unavailable" : undefined}
          >
            {duration === undefined ? "—" : `${(duration / 1_000).toFixed(1)}s`}
          </span>
          <Icon name="chevronUp" data-chevron size="sm" />
        </button>
      </Collapsible.Trigger>
      <Collapsible.Content className={collapsibleContentStyle}>
        <div className={toolSubItemListStyle}>
          <strong>{toolName}</strong>
          {href && !errored && (
            <a href={href} target="_blank" rel="noopener noreferrer">
              Open user guide
            </a>
          )}
          <strong>Arguments</strong>
          <pre className={toolPayloadStyle}>
            {JSON.stringify(args, null, 2)}
          </pre>
          <strong>Result</strong>
          <pre className={toolPayloadStyle}>
            {tool.errorText ??
              (result === undefined
                ? cancelled
                  ? "Cancelled before a result was received"
                  : tool.noResult
                    ? tool.stateLabel
                    : "Pending"
                : JSON.stringify(result, null, 2))}
          </pre>
          {items.map((item, index) => (
            // oxlint-disable-next-line react/no-array-index-key
            <div className={toolSubItemStyle} key={`${toolCallId}-${index}`}>
              {item}
            </div>
          ))}
        </div>
      </Collapsible.Content>
    </Collapsible.Root>
  );
};
