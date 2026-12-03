/**
 * A figure's net as an svg: its nodes, which the reader drags or moves with
 * the arrow keys, and its arcs along the lines routing gave them.
 */

import "./figures.css";
import { type ReactNode, useRef } from "react";

import { classicNodeDimensions, type Point } from "@hashintel/petrinaut-core";

import {
  type FigureNode,
  headPath,
  linePath,
  type RoutedFigureArc,
} from "./figure-net";

/** How far an arrow key moves a node. */
const keyStep = 10;

const keySteps: Record<string, Point> = {
  ArrowLeft: { x: -keyStep, y: 0 },
  ArrowRight: { x: keyStep, y: 0 },
  ArrowUp: { x: 0, y: -keyStep },
  ArrowDown: { x: 0, y: keyStep },
};

/** Where a pointer is, in the units of the net. */
const netPoint = (
  svg: SVGSVGElement | null,
  pointer: { clientX: number; clientY: number },
): Point => {
  const { x, y } = new DOMPoint(
    pointer.clientX,
    pointer.clientY,
  ).matrixTransform(svg?.getScreenCTM()?.inverse());
  return { x, y };
};

const NodeShape = ({ kind }: Pick<FigureNode, "kind">) => {
  if (kind === "point") {
    return (
      <>
        {/* Wider than the dot, so a finger finds it. */}
        <circle r={22} className="pnd-net-reach" />
        <circle r={8} className="pnd-net-point" />
      </>
    );
  }
  const { width, height } = classicNodeDimensions[kind];
  return (
    <rect
      x={-width / 2}
      y={-height / 2}
      width={width}
      height={height}
      rx={kind === "place" ? Math.min(width, height) / 2 : 4}
      className="pnd-net-node"
    />
  );
};

export const NetView = ({
  label,
  width,
  height,
  nodes,
  arcs,
  onMove,
  under,
  over,
}: {
  /** What the figure shows, for a reader who cannot see it. */
  label: string;
  width: number;
  height: number;
  nodes: readonly FigureNode[];
  arcs: readonly RoutedFigureArc[];
  onMove: (id: string, position: Point) => void;
  /** Drawn under the arcs and the nodes, in the units of the net. */
  under?: ReactNode;
  /** Drawn over the arcs and the nodes. */
  over?: ReactNode;
}) => {
  // The node being dragged, and where the pointer took hold of it.
  const drag = useRef<{ id: string; grip: Point } | null>(null);

  const inside = ({ x, y }: Point): Point => ({
    x: Math.max(0, Math.min(width, x)),
    y: Math.max(0, Math.min(height, y)),
  });

  return (
    <svg
      className="pnd-net"
      viewBox={`0 0 ${width} ${height}`}
      role="group"
      aria-label={label}
    >
      {under}
      {arcs.map(({ id, line }) => (
        <g key={id}>
          <path className="pnd-net-arc" d={linePath(line)} />
          <path className="pnd-net-head" d={headPath(line)} />
        </g>
      ))}
      {nodes.map((node) => (
        <g
          key={node.id}
          transform={`translate(${node.position.x} ${node.position.y})`}
          {...(node.movable
            ? {
                className: "pnd-net-movable",
                tabIndex: 0,
                role: "button",
                "aria-label": `${node.label}: drag it, or move it with the arrow keys`,
                onPointerDown: (event) => {
                  const pointer = netPoint(
                    event.currentTarget.ownerSVGElement,
                    event,
                  );
                  drag.current = {
                    id: node.id,
                    grip: {
                      x: node.position.x - pointer.x,
                      y: node.position.y - pointer.y,
                    },
                  };
                  event.currentTarget.setPointerCapture(event.pointerId);
                },
                onPointerMove: (event) => {
                  if (drag.current?.id !== node.id) {
                    return;
                  }
                  const pointer = netPoint(
                    event.currentTarget.ownerSVGElement,
                    event,
                  );
                  onMove(
                    node.id,
                    inside({
                      x: pointer.x + drag.current.grip.x,
                      y: pointer.y + drag.current.grip.y,
                    }),
                  );
                },
                onPointerUp: () => {
                  drag.current = null;
                },
                onPointerCancel: () => {
                  drag.current = null;
                },
                onKeyDown: (event) => {
                  const step = keySteps[event.key];
                  if (step) {
                    // An arrow key would scroll the page as well.
                    event.preventDefault();
                    onMove(
                      node.id,
                      inside({
                        x: node.position.x + step.x,
                        y: node.position.y + step.y,
                      }),
                    );
                  }
                },
              }
            : {})}
        >
          <NodeShape kind={node.kind} />
          {node.kind === "point" ? null : (
            <text className="pnd-net-label" dy="0.35em">
              {node.label}
            </text>
          )}
        </g>
      ))}
      {over}
    </svg>
  );
};
