import { Collapsible } from "@ark-ui/react/collapsible";

import { Icon, LoadingSpinner } from "@hashintel/ds-components";
import { css, cva } from "@hashintel/ds-helpers/css";

import { useAssistantChatApi } from "../../chat-api";
import { collapsibleContentStyle } from "../shared/collapsible-content-style";
import { InteractiveToolItem } from "./tool-item/interactive-tool-item";

import type { OnInteractiveToolSubmit, ToolRenderItem } from "../tool-list";

const toolItemCollapsibleStyle = css({
  "& > button": {
    borderRadius: "[0]",
  },
});

const toolTextStyle = css({
  display: "flex",
  flex: "[1]",
  flexDirection: "column",
  gap: "[2px]",
});

const toolDetailStyle = css({
  display: "block",
  color: "neutral.s50",
  textStyle: "xs",
});

const toolSubItemListStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "1",
  padding: "[4px 8px 8px 30px]",
  color: "neutral.s50",
  textStyle: "xs",
  fontWeight: "medium",
});

const toolSubItemStyle = css({
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const toolItemStyle = cva({
  base: {
    display: "flex",
    alignItems: "center",
    gap: "2",
    width: "full",
    minHeight: "8",
    paddingX: "2",
    paddingY: "[5px]",
    borderWidth: "thin",
    borderStyle: "solid",
    borderRadius: "lg",
    color: "neutral.s60",
    fontSize: "sm",
    fontWeight: "medium",
    textAlign: "left",
    cursor: "default",
    _enabled: {
      cursor: "pointer",
    },
    "& svg[data-chevron]": {
      transition: "[transform 150ms ease-out]",
    },
    "&[data-state=closed] svg[data-chevron]": {
      transform: "[rotate(180deg)]",
    },
  },
  variants: {
    tone: {
      danger: {
        backgroundColor: "red.s20",
        borderColor: "red.a30",
        color: "red.s20.fg",
      },
      info: {
        backgroundColor: "blue.s20",
        borderColor: "blue.a30",
        color: "blue.s20.fg",
      },
      neutral: {
        backgroundColor: "neutral.s10",
        borderColor: "neutral.a30",
      },
      pending: {
        backgroundColor: "yellow.s20",
        borderColor: "yellow.a30",
        color: "yellow.s20.fg",
      },
      success: {
        backgroundColor: "green.s20",
        borderColor: "green.a30",
        color: "green.s20.fg",
      },
    },
    link: {
      true: {
        cursor: "pointer",
        textDecoration: "none",
      },
    },
  },
});

const toolStatusStyle = cva({
  base: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    width: "[14px]",
    height: "[14px]",
    borderRadius: "full",
    flexShrink: 0,
    boxShadow: "[0px 0px 0px 1px white]",
    color: "white",
  },
  variants: {
    tone: {
      danger: {
        backgroundColor: "red.s50",
        color: "red.s50.fg",
      },
      info: {
        backgroundColor: "blue.s50",
        color: "blue.s50.fg",
      },
      neutral: {
        backgroundColor: "neutral.s60",
      },
      pending: {
        backgroundColor: "yellow.s30",
        color: "yellow.s30.fg",
      },
      success: {
        backgroundColor: "green.s50",
        color: "green.s50.fg",
      },
    },
    state: {
      active: {
        backgroundColor: "white",
        borderWidth: "thin",
        borderStyle: "dashed",
        borderColor: "blue.s30",
        color: "blue.s30",
      },
      complete: {},
      error: {
        backgroundColor: "red.s50",
      },
    },
  },
});

const toolProgressSpinnerStyle = css({
  "@media (prefers-reduced-motion: reduce)": {
    animation: "[none !important]",
  },
});

/** One tool call's row: its status, title and detail, expanding to its items. */
export const ToolItem = ({
  onInteractiveToolSubmit,
  tool,
  stopped,
}: {
  onInteractiveToolSubmit?: OnInteractiveToolSubmit;
  tool: ToolRenderItem;
  stopped: boolean;
}) => {
  const { editor } = useAssistantChatApi();
  const cancelled =
    stopped &&
    (tool.state === "input-streaming" || tool.state === "input-available");
  if (tool.interactive && !cancelled) {
    return (
      <InteractiveToolItem
        onInteractiveToolSubmit={onInteractiveToolSubmit}
        tool={tool}
      />
    );
  }

  const complete = tool.state === "output-available";
  const errored = tool.state === "output-error";
  const stateLabel = cancelled ? "Cancelled" : tool.stateLabel || undefined;
  const inProgress =
    !cancelled &&
    (tool.state === "input-streaming" || tool.state === "input-available");
  const toolStatus = cancelled ? "cancelled" : undefined;
  const target = tool.summary.target;
  const href = tool.summary.href;
  const children = tool.summary.items ?? [];
  const expandable = children.length > 0;
  const title = errored
    ? (tool.errorText ?? "Tool failed")
    : tool.summary.title;

  if (href && !errored) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className={toolItemStyle({ tone: tool.tone, link: true })}
        data-tone={tool.tone}
        aria-busy={inProgress ? true : undefined}
      >
        <span
          className={toolStatusStyle({
            state: complete ? "complete" : "active",
            tone: tool.tone,
          })}
          data-tool-status={toolStatus}
        >
          {complete ? (
            <Icon name="check" size="xs" />
          ) : inProgress ? (
            <LoadingSpinner
              aria-hidden="true"
              className={toolProgressSpinnerStyle}
              data-tool-progress-spinner
              size="xs"
              variant="bars"
            />
          ) : null}
        </span>
        <span className={toolTextStyle}>
          <span>{title}</span>
          {tool.summary.detail && (
            <span className={toolDetailStyle} data-testid="tool-detail">
              {tool.summary.detail}
            </span>
          )}
          {stateLabel && <span className={toolDetailStyle}>{stateLabel}</span>}
        </span>
      </a>
    );
  }

  const button = (
    <button
      type="button"
      className={toolItemStyle({ tone: tool.tone })}
      data-tone={tool.tone}
      disabled={!target && !expandable}
      aria-busy={inProgress ? true : undefined}
      onClick={() => {
        if (target) {
          editor.reveal(target);
        }
      }}
    >
      <span
        className={toolStatusStyle({
          state: errored ? "error" : complete ? "complete" : "active",
          tone: tool.tone,
        })}
        data-tool-status={toolStatus}
      >
        {errored ? (
          <Icon name="close" size="xs" />
        ) : tool.notApplied ? (
          <Icon name="dash" size="xs" data-tool-result-icon="not-applied" />
        ) : complete ? (
          <Icon name="check" size="xs" data-tool-result-icon="complete" />
        ) : inProgress ? (
          <LoadingSpinner
            aria-hidden="true"
            className={toolProgressSpinnerStyle}
            data-tool-progress-spinner
            size="xs"
            variant="bars"
          />
        ) : null}
      </span>
      <span className={toolTextStyle}>
        <span>{title}</span>
        {errored ? (
          <span className={toolDetailStyle} data-testid="tool-detail">
            {tool.toolName}
          </span>
        ) : tool.summary.detail ? (
          <span className={toolDetailStyle} data-testid="tool-detail">
            {tool.summary.detail}
          </span>
        ) : null}
        {stateLabel && <span className={toolDetailStyle}>{stateLabel}</span>}
      </span>
      {expandable && <Icon name="chevronUp" data-chevron size="sm" />}
    </button>
  );

  if (!expandable) {
    return button;
  }

  return (
    <Collapsible.Root className={toolItemCollapsibleStyle} defaultOpen={false}>
      <Collapsible.Trigger asChild>{button}</Collapsible.Trigger>
      <Collapsible.Content className={collapsibleContentStyle}>
        <div className={toolSubItemListStyle}>
          {children.map((item, index) => (
            // oxlint-disable-next-line react/no-array-index-key
            <div className={toolSubItemStyle} key={`${tool.id}-${index}`}>
              {item}
            </div>
          ))}
        </div>
      </Collapsible.Content>
    </Collapsible.Root>
  );
};
