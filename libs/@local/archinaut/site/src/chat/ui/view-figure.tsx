/**
 * A view the agent drew, laid out in the browser from its graph: nodes
 * with a page link to it, edges styled by kind, the notes the drawing
 * cannot carry below it.
 */

import { useId } from "react";

import { hrefOf } from "../../pages";
import { labelOf, layoutView, type PlacedNode } from "../view-layout";

import type { ViewGraph } from "../protocol";

const NodeBox = ({ box }: { box: PlacedNode }) => {
  const { node } = box;
  const shape = (
    <g
      className="pnd-chat-node"
      data-kind={node.kind}
      data-emphasis={node.emphasis}
    >
      <title>
        {node.summary === "" ? node.label : `${node.label}: ${node.summary}`}
      </title>
      <rect
        x={box.x}
        y={box.y}
        width={box.width}
        height={box.height}
        rx={node.kind === "interface" ? box.height / 2 : 6}
      />
      <text x={box.x + box.width / 2} y={box.y + box.height / 2}>
        {labelOf(node)}
      </text>
    </g>
  );
  return node.pageSlug === null ? (
    shape
  ) : (
    <a href={hrefOf(node.pageSlug)}>{shape}</a>
  );
};

export const ViewFigure = ({ graph }: { graph: ViewGraph }) => {
  const arrow = useId();
  const layout = layoutView(graph);
  return (
    <figure className="pnd-chat-view">
      <figcaption>{graph.title}</figcaption>
      <div className="pnd-chat-view-scroll">
        <svg
          role="img"
          aria-label={graph.title}
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          width={layout.width}
          height={layout.height}
        >
          <defs>
            <marker
              id={arrow}
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M0 0 L10 5 L0 10 z" fill="context-stroke" />
            </marker>
          </defs>
          {layout.edges.map((placed) => (
            <path
              key={`${placed.edge.from}->${placed.edge.to}:${placed.edge.kind}`}
              className="pnd-chat-edge"
              data-kind={placed.edge.kind}
              d={placed.path}
              markerEnd={`url(#${arrow})`}
              strokeWidth={Math.min(3, 1 + Math.log2(placed.edge.weight))}
            >
              {placed.edge.label === null ? null : (
                <title>{placed.edge.label}</title>
              )}
            </path>
          ))}
          {layout.nodes.map((box) => (
            <NodeBox key={box.node.id} box={box} />
          ))}
        </svg>
      </div>
      {graph.notes.length === 0 ? null : (
        <ul className="pnd-chat-view-notes">
          {graph.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
    </figure>
  );
};
