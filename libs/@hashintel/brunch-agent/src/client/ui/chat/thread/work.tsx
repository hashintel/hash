import { Collapsible } from "@ark-ui/react/collapsible";
import {
  useAuiState,
  type MessagePrimitive,
  type PartState,
} from "@assistant-ui/react";
import { use, useEffect, useRef, useState, type ReactNode } from "react";

import { Icon, LoadingSpinner } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { collapsibleContentStyle } from "../../shared/collapsible-content-style";
import { FoldTriggerContext } from "../../shared/fold-trigger";
import { isStopped } from "../../shared/message-status";
import { Markdown } from "../markdown";
import { markdownStyle } from "../markdown/markdown-style";
import {
  ThreadSettingsContext,
  ToolStatusLabelContext,
} from "./thread-settings";
import { WorkIcon, workFoldStyle, workTriggerStyle } from "./work-status";

type GroupPart = MessagePrimitive.GroupedParts.GroupPart;

/** What a work fold's header says about its group. */
type WorkStatus = "streaming" | "settled" | "approval" | "stopped";

const awaitsDecision = (group: GroupPart) => group.counts.requiresAction > 0;

const workStatusOf = (group: GroupPart, stopped: boolean): WorkStatus =>
  group.status.type === "running"
    ? "streaming"
    : awaitsDecision(group)
      ? "approval"
      : stopped
        ? "stopped"
        : "settled";

const seconds = (milliseconds: number) =>
  Math.max(0, Math.floor(milliseconds / 1_000));

/** The span of a group's timed parts, once every one of them has finished. */
const settledSpanOf = (group: GroupPart) =>
  group.timing?.completedAt === undefined
    ? undefined
    : group.timing.completedAt - group.timing.startedAt;

/**
 * How long a fold has been seen streaming, summed across its streaming spans
 * so a pause does not restart it. Nothing ticks while it streams, since its
 * header then names what runs; the total is published each time it stops.
 * Undefined until it has stopped once.
 */
const useStreamedDuration = (streaming: boolean) => {
  const [duration, setDuration] = useState<number>();
  const totalRef = useRef(0);
  useEffect(() => {
    if (!streaming) return;
    const startedAt = Date.now();
    return () => {
      totalRef.current += Date.now() - startedAt;
      setDuration(totalRef.current);
    };
  }, [streaming]);
  return duration;
};

/** What a running fold's header says while its reasoning streams. */
const thinkingLabel = "Thinking…";

/**
 * What a running fold's header says, decided here alone: what is happening
 * now. "Thinking…" while its reasoning streams; while a call runs, the call's
 * title when its host names one, such as "Record in the Ledger"; otherwise
 * the thread's working label.
 */
const runningWorkLabel = (
  running: RunningPart | undefined,
  toolStatusLabel: ((toolName: string) => string | undefined) | undefined,
  workingLabel: string,
) =>
  running?.type === "reasoning"
    ? thinkingLabel
    : ((running === undefined
        ? undefined
        : toolStatusLabel?.(running.toolName)) ?? workingLabel);

type RunningPart =
  | { readonly type: "reasoning" }
  | { readonly type: "tool-call"; readonly toolName: string };

/** The last running reasoning or tool call among a group's parts. */
const useRunningPart = (group: GroupPart): RunningPart | undefined => {
  const lastRunningOf = (parts: readonly PartState[]) =>
    [...group.indices]
      .reverse()
      .map((index) => parts[index])
      .find(
        (part) =>
          part?.status.type === "running" &&
          (part.type === "reasoning" || part.type === "tool-call"),
      );
  const type = useAuiState((state) => lastRunningOf(state.message.parts)?.type);
  const toolName = useAuiState((state) => {
    const part = lastRunningOf(state.message.parts);
    return part?.type === "tool-call" ? part.toolName : undefined;
  });
  return type === "reasoning"
    ? { type: "reasoning" }
    : toolName === undefined
      ? undefined
      : { type: "tool-call", toolName };
};

/**
 * Whether a work fold or tool group is open: closed until the person opens it,
 * and open whatever they chose while a call in it awaits their decision. A
 * fold that opened for a decision stays open once it is answered, until the
 * person closes it. Their own choice holds as the reply moves on, and nothing
 * else opens one.
 */
const useFoldDisclosure = (awaitsPerson: boolean) => {
  const [chosen, setChosen] = useState(false);
  if (awaitsPerson && !chosen) {
    setChosen(true);
  }
  return {
    open: awaitsPerson || chosen,
    onOpenChange: (details: { open: boolean }) => setChosen(details.open),
  };
};

const workDetailsStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "2",
  margin: "[4px 0 2px 5px]",
  paddingLeft: "3",
  borderLeft: "[2px solid {colors.neutral.a30}]",
});

/**
 * A run of a reply's reasoning and tool calls behind one header, open as
 * `useFoldDisclosure` says.
 */
export const WorkFold = ({
  group,
  children,
}: {
  group: GroupPart;
  children: ReactNode;
}) => {
  const { workingLabel } = use(ThreadSettingsContext);
  const toolStatusLabel = use(ToolStatusLabelContext);
  const stopped = useAuiState((state) => isStopped(state.message.status));
  const status = workStatusOf(group, stopped);
  const running = useRunningPart(group);
  const observed = useStreamedDuration(status === "streaming");
  const duration = observed ?? settledSpanOf(group);
  const disclosure = useFoldDisclosure(awaitsDecision(group));
  const trigger = useRef<HTMLButtonElement>(null);
  const label =
    status === "streaming"
      ? runningWorkLabel(running, toolStatusLabel, workingLabel)
      : status === "approval"
        ? "Approval required"
        : status === "stopped"
          ? "Stopped"
          : duration === undefined
            ? "Activity"
            : `Activity · ${seconds(duration)}s`;
  return (
    <Collapsible.Root
      className={workFoldStyle}
      {...disclosure}
      data-work-status={status}
    >
      <Collapsible.Trigger
        ref={trigger}
        className={workTriggerStyle}
        data-working={status === "streaming"}
      >
        <WorkIcon working={status === "streaming"} />
        <span data-label>{label}</span>
        <Icon name="chevronUp" size="xs" data-chevron />
      </Collapsible.Trigger>
      <Collapsible.Content className={collapsibleContentStyle}>
        <div data-work-details className={workDetailsStyle}>
          <FoldTriggerContext value={trigger}>{children}</FoldTriggerContext>
        </div>
      </Collapsible.Content>
    </Collapsible.Root>
  );
};

const groupTriggerStyle = css({
  display: "inline-flex",
  alignItems: "center",
  alignSelf: "flex-start",
  gap: "1",
  padding: "[2px 6px 2px 2px]",
  border: "none",
  borderRadius: "md",
  backgroundColor: "[transparent]",
  color: "neutral.s80",
  textStyle: "xs",
  fontWeight: "medium",
  cursor: "pointer",
  _hover: { color: "neutral.s90", backgroundColor: "neutral.a20" },
  _focusVisible: { outline: "[2px solid {colors.blue.s90}]" },
  "& svg[data-chevron]": { transition: "[transform 150ms ease-out]" },
  "&[data-state=closed] svg[data-chevron]": { transform: "[rotate(90deg)]" },
  "&[data-state=open] svg[data-chevron]": { transform: "[rotate(180deg)]" },
});

const toolGroupContentStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "1",
  margin: "[2px 0 4px 7px]",
  paddingLeft: "2.5",
  borderLeft: "[2px solid {colors.neutral.a30}]",
});

/**
 * Consecutive tool calls behind a count, open as `useFoldDisclosure` says.
 */
export const ToolGroup = ({
  group,
  children,
}: {
  group: GroupPart;
  children: ReactNode;
}) => {
  const active = group.status.type === "running";
  const stopped = useAuiState((state) => isStopped(state.message.status));
  const disclosure = useFoldDisclosure(awaitsDecision(group));
  const trigger = useRef<HTMLButtonElement>(null);
  const count = group.indices.length;
  return (
    <Collapsible.Root {...disclosure}>
      <Collapsible.Trigger ref={trigger} className={groupTriggerStyle}>
        {active ? (
          <LoadingSpinner size="xs" aria-hidden="true" />
        ) : (
          <Icon name="lightning" size="xs" />
        )}
        {active
          ? "Running tools"
          : `${stopped ? "Stopped after" : "Used"} ${count} ${count === 1 ? "tool" : "tools"}`}
        <Icon name="chevronUp" size="xs" data-chevron />
      </Collapsible.Trigger>
      <Collapsible.Content className={collapsibleContentStyle}>
        <div className={toolGroupContentStyle}>
          <FoldTriggerContext value={trigger}>{children}</FoldTriggerContext>
        </div>
      </Collapsible.Content>
    </Collapsible.Root>
  );
};

const reasoningTriggerStyle = css({
  display: "inline-flex",
  alignItems: "center",
  alignSelf: "flex-start",
  gap: "1",
  maxWidth: "full",
  padding: "[2px 6px 2px 2px]",
  border: "none",
  borderRadius: "md",
  backgroundColor: "[transparent]",
  color: "neutral.s80",
  textStyle: "xs",
  fontWeight: "medium",
  textAlign: "left",
  cursor: "pointer",
  _hover: { color: "neutral.s90", backgroundColor: "neutral.a20" },
  _focusVisible: { outline: "[2px solid {colors.blue.s90}]" },
  "& svg[data-chevron]": { transition: "[transform 150ms ease-out]" },
  "&[data-state=closed] svg[data-chevron]": { transform: "[rotate(90deg)]" },
  "&[data-state=open] svg[data-chevron]": { transform: "[rotate(180deg)]" },
});

const reasoningElapsedStyle = css({
  flexShrink: "[0]",
  whiteSpace: "nowrap",
  fontVariantNumeric: "tabular-nums",
  fontWeight: "normal",
});

const reasoningTextStyle = css({
  position: "relative",
  display: "flex",
  flexDirection: "column",
  gap: "2",
  overflow: "hidden",
  color: "neutral.s90",
  fontSize: "sm",
  fontWeight: "medium",
  lineHeight: "[1.5]",
  borderLeft: "[2px solid {colors.neutral.a30}]",
  marginLeft: "2",
  paddingLeft: "3",
});

const formatDuration = (milliseconds: number) => {
  const total = seconds(milliseconds);
  const minutes = Math.floor(total / 60);
  return minutes > 0
    ? `${minutes}m ${(total % 60).toString().padStart(2, "0")}s`
    : `${total}s`;
};

/**
 * How long a reasoning group has run, from the times its parts carry: counting
 * while it streams, fixed once it ends. History without times has none.
 */
const useReasoningDuration = (group: GroupPart, streaming: boolean) => {
  const startedAt = group.timing?.startedAt;
  const completedAt = group.timing?.completedAt;
  const ticking =
    streaming && startedAt !== undefined && completedAt === undefined;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return;
    const tick = () => setNow(Date.now());
    tick();
    const interval = window.setInterval(tick, 1_000);
    return () => window.clearInterval(interval);
  }, [ticking]);
  return startedAt === undefined
    ? undefined
    : formatDuration((completedAt ?? now) - startedAt);
};

/**
 * Consecutive reasoning parts behind one trigger. It opens while it streams
 * and closes when it ends, unless the person has opened or closed it by hand.
 */
export const ReasoningGroup = ({
  group,
  children,
}: {
  group: GroupPart;
  children: ReactNode;
}) => {
  const streaming = group.status.type === "running";
  const duration = useReasoningDuration(group, streaming);
  const [chosen, setChosen] = useState<boolean>();
  const open = chosen ?? streaming;
  return (
    <Collapsible.Root
      className={css({ display: "flex", flexDirection: "column", gap: "1" })}
      open={open}
      onOpenChange={(details) => setChosen(details.open)}
      data-reasoning
    >
      <Collapsible.Trigger className={reasoningTriggerStyle}>
        <Icon name="lightbulbOn" size="xs" />
        <span>
          {streaming
            ? "Thinking"
            : duration === undefined
              ? "Thought"
              : `Thought for ${duration}`}
        </span>
        {streaming && duration !== undefined && (
          <span
            className={reasoningElapsedStyle}
            aria-label={`Reasoning time ${duration}`}
          >
            {duration}
          </span>
        )}
        <Icon name="chevronUp" data-chevron size="xs" />
      </Collapsible.Trigger>
      <Collapsible.Content className={collapsibleContentStyle}>
        <div className={reasoningTextStyle} aria-busy={streaming || undefined}>
          {children}
        </div>
      </Collapsible.Content>
    </Collapsible.Root>
  );
};

/**
 * A summary block may open with its heading, as `**Heading**` or `# Heading`
 * on a line of its own. While it streams, the heading counts only once its
 * line has ended, so it doesn't flicker as it arrives.
 */
const reasoningHeadingPattern =
  /^\s*(?:\*\*([^*\n]+?)\*\*|#+\s+([^\n]+))\s*(?:\n|$)/u;

export const extractReasoningHeading = (
  text: string,
  streaming: boolean,
): { heading?: string; body: string } => {
  const match = text.match(reasoningHeadingPattern);
  if (!match || (streaming && !match[0].includes("\n"))) {
    return { body: text };
  }
  const heading = (match[1] ?? match[2])?.trim();
  return heading
    ? { heading, body: text.slice(match[0].length).trimStart() }
    : { body: text };
};

/** One reasoning part's text, under its group's trigger. */
export const ReasoningText = () => {
  const text = useAuiState((state) =>
    state.part.type === "reasoning" ? state.part.text.trim() : "",
  );
  const streaming = useAuiState(
    (state) => state.part.status.type === "running",
  );
  const { heading, body } = extractReasoningHeading(text, streaming);
  return (
    <div className={markdownStyle}>
      {heading && <strong>{heading}</strong>}
      <Markdown isStreaming={streaming}>{body}</Markdown>
    </div>
  );
};
