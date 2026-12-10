import { Button, ButtonGroup, Icon, Menu } from "@hashintel/ds-components";
import { css, cva } from "@hashintel/ds-helpers/css";

import type { FlowNetControls } from "../../../shared/flow-visualizer/flow-net-view";
import type { FlowShape } from "./run-path";
import type { MenuItem } from "@hashintel/ds-components";
import type { ReactNode } from "react";

const host = css({
  position: "relative",
  display: "flex",
  flex: "1",
  minWidth: "0",
  minHeight: "0",
});

/*
 * Provisional until designed, and only decided here: the top left of the canvas, in a box like the canvas toolbar's,
 * so it reads as a canvas control rather than as tabs. Over the net, Petrinaut's header is left out, and the box also
 * holds the way between the net's subnets.
 */
const floating = css({
  position: "absolute",
  zIndex: "docked",
  top: "4",
  left: "4",
  display: "flex",
  alignItems: "center",
  gap: "1",
  p: "1",
  borderRadius: "lg",
  bg: "bgSolid.min",
  borderWidth: "1px",
  borderStyle: "solid",
  borderColor: "bd.subtle",
  boxShadow: "sm",
});
const divider = css({
  alignSelf: "stretch",
  width: "[1px]",
  my: "1",
  bg: "bd.subtle",
});
const netRow = css({ display: "flex", alignItems: "center", gap: "2" });
/* The subnet's own color, as Petrinaut gives its glyph. */
const netGlyph = css({ display: "flex", color: "fg.muted" });

/* Over the net, below the switch, whose box there is wider for the net's subnets. */
const notices = cva({
  base: {
    position: "absolute",
    zIndex: "docked",
    left: "4",
    right: "4",
    display: "flex",
    flexDirection: "column",
    gap: "2",
    maxWidth: "[560px]",
    mx: "auto",
  },
  variants: { overNet: { false: { top: "4" }, true: { top: "16" } } },
});

/** Banners floating over the top of the canvas or the net, as the switch does. */
export const CanvasNotices = ({
  overNet = false,
  coveredRight = 0,
  children,
}: {
  /** Whether they float over the net, below the switch. */
  overNet?: boolean;
  /** How much of the canvas's right a panel covers. */
  coveredRight?: number;
  children: ReactNode;
}) => (
  <div
    className={notices({ overNet })}
    style={coveredRight ? { right: coveredRight + 16 } : undefined}
  >
    {children}
  </div>
);

/** Fills the editor's body with the net, or why there's none, for {@link NetSwitch} to float over. */
export const NetSwitchHost = ({ children }: { children: ReactNode }) => (
  <div className={host}>{children}</div>
);

const NetGlyph = ({
  componentId,
  displayColor,
}: {
  componentId: string | null;
  displayColor?: string;
}) => (
  <span
    aria-hidden
    className={netGlyph}
    style={displayColor ? { color: displayColor } : undefined}
  >
    <Icon
      name={componentId === null ? "diagramProject" : "diagramNested"}
      size="xs"
    />
  </span>
);

/** Opens the net's root or one of its subnets, as Petrinaut's net selector does. */
const NetPicker = ({ nets, openComponentId, onOpen }: FlowNetControls) => {
  const open =
    nets.find(({ componentId }) => componentId === openComponentId) ?? nets[0];

  if (!open || nets.length < 2) {
    return null;
  }

  const items: MenuItem[] = nets.map(({ componentId, name, displayColor }) => ({
    id: componentId ?? "root",
    text: (
      <span className={netRow}>
        <NetGlyph componentId={componentId} displayColor={displayColor} />
        {name}
      </span>
    ),
    selected: componentId === open.componentId,
    onClick: () => onOpen(componentId),
  }));

  return (
    <Menu
      items={items}
      trigger={
        <Button
          variant="ghost"
          size="sm"
          prefix={
            <NetGlyph
              componentId={open.componentId}
              displayColor={open.displayColor}
            />
          }
          suffix={<Icon name="chevronDown" size="xs" />}
          aria-label={`Select net. Current net: ${open.name}`}
        >
          {open.name}
        </Button>
      }
    />
  );
};

/**
 * Switches between the flow's steps and its Petri net. Goes after what it floats over. Over the net, it also holds the
 * way between the net's subnets, given the net's controls.
 */
export const NetSwitch = ({
  shape,
  onShapeChange,
  netControls,
}: {
  shape: FlowShape;
  onShapeChange: (shape: FlowShape) => void;
  netControls?: FlowNetControls;
}) => (
  <div className={floating}>
    <div role="group" aria-label="Show the flow as">
      <ButtonGroup spacing="xxs" noWrap>
        <Button
          variant={shape === "flow" ? "subtle" : "ghost"}
          size="sm"
          iconName="diagramSubtask"
          aria-pressed={shape === "flow"}
          onClick={() => onShapeChange("flow")}
        >
          Flow
        </Button>
        <Button
          variant={shape === "net" ? "subtle" : "ghost"}
          size="sm"
          iconName="diagramProject"
          aria-pressed={shape === "net"}
          onClick={() => onShapeChange("net")}
        >
          Petri net
        </Button>
      </ButtonGroup>
    </div>
    {netControls && netControls.nets.length > 1 && (
      <>
        <span className={divider} />
        <NetPicker {...netControls} />
      </>
    )}
  </div>
);
