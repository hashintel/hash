/** @vitest-environment jsdom */
import { cleanup, render } from "@testing-library/react";
import { ConnectionLineType, type InternalNode, Position } from "@xyflow/react";
import { afterEach, describe, expect, it } from "vitest";

import { OutlineConnectionLine } from "./outline-connection-line";
import { nodes } from "./scene.test-helpers";

import type { NodeType } from "./react-flow-types";

afterEach(cleanup);

/** A node of the test scene as React Flow hands it to the connection line. */
const flowNode = (id: string) => {
  const data = nodes.find((node) => node.id === id);
  if (!data) {
    throw new Error(`no node ${id}`);
  }
  return { id, data } as unknown as InternalNode<NodeType>;
};

const handle = {
  id: null,
  nodeId: "place",
  type: "source" as const,
  position: Position.Right,
  x: 0,
  y: 0,
  width: 1,
  height: 1,
};

/**
 * The line and the head of an arc drawn from the place, with the pointer
 * over the transition.
 */
const drawn = (connectionStatus: "valid" | "invalid") => {
  const { container } = render(
    <svg>
      <OutlineConnectionLine
        connectionLineType={ConnectionLineType.Bezier}
        fromNode={flowNode("place")}
        fromHandle={handle}
        fromX={50}
        fromY={0}
        fromPosition={Position.Right}
        toNode={flowNode("transition")}
        toHandle={{ ...handle, nodeId: "transition", type: "target" }}
        toX={220}
        toY={200}
        toPosition={Position.Left}
        connectionStatus={connectionStatus}
        pointer={{ x: 220, y: 200 }}
      />
    </svg>,
  );
  const [line, head] = [...container.querySelectorAll("path")].map((path) =>
    path.getAttribute("d"),
  );
  cleanup();
  return { line, head };
};

describe("the arc being drawn", () => {
  it("leaves the outline of its source towards the centre of what it is drawn to", () => {
    // The place is a circle of radius 50 about the origin, and the
    // transition is three across and two down from it.
    expect(drawn("valid").line).toMatch(/^M41\.6,27\.74C/);
  });

  it("ends at the pointer until its target is valid", () => {
    expect(drawn("invalid").head).toMatch(/^M220,200L/);
  });

  it("ends short of the outline of its target once the target is valid", () => {
    const { line, head } = drawn("valid");
    expect(line).not.toBe(drawn("invalid").line);
    expect(head).not.toMatch(/^M220,200L/);
  });
});
