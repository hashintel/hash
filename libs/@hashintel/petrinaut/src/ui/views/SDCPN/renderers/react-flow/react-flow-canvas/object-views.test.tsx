/** @vitest-environment jsdom */
import { cleanup, render } from "@testing-library/react";
import { type NodeProps, ReactFlowProvider } from "@xyflow/react";
import { afterEach, expect, it } from "vitest";

import { createObjectViewRegistry } from "../../../../../object-views/object-view-registry";
import { ObjectViewsContext } from "../../../../../object-views/use-object-view";
import {
  type CanvasFrameStore,
  CanvasFrameStoreContext,
} from "../../../canvas-frame-store-context";
import { ArcItem } from "./arc-layer/arc-item";
import { arcShapes } from "./arc-layer/arc-shapes";
import { classicNodeTypes, compactNodeTypes } from "./node-types";
import { nodes, scene } from "./scene.test-helpers";

import type { ReactNode } from "react";

afterEach(cleanup);

const frameStore: CanvasFrameStore = {
  subscribe: () => () => {},
  getTokenLabel: () => null,
  getTransitionFrame: () => null,
};

const renderInRegistry = (children: ReactNode) => {
  const registry = createObjectViewRegistry();
  const view = render(
    <ObjectViewsContext value={registry}>
      <ReactFlowProvider>
        <CanvasFrameStoreContext value={frameStore}>
          {children}
        </CanvasFrameStoreContext>
      </ReactFlowProvider>
    </ObjectViewsContext>,
  );

  return { registry, ...view };
};

const nodeCases = [
  ["compact", compactNodeTypes] as const,
  ["classic", classicNodeTypes] as const,
].flatMap(([style, types]) =>
  nodes.map(
    (node) =>
      [
        `${style} ${node.kind}`,
        node,
        types[node.kind] as React.ComponentType<NodeProps>,
      ] as const,
  ),
);

it.each(nodeCases)(
  "a %s registers its element for as long as it is mounted",
  (_name, node, Component) => {
    const { registry, container, unmount } = renderInRegistry(
      <Component {...({ id: node.id, data: node } as unknown as NodeProps)} />,
    );
    const item = { type: node.kind, id: node.id };
    const [element, ...others] = registry.elementsOf(item);

    expect(others).toEqual([]);
    expect(element && container.contains(element)).toBe(true);
    // The halo of a highlight is drawn behind this child.
    expect(element?.querySelector(":scope > .node-surface")).not.toBeNull();
    unmount();
    expect(registry.elementsOf(item)).toEqual([]);
  },
);

it("an arc registers its element", () => {
  const { list } = arcShapes(scene, new Map(), new Set());
  const { registry, container } = renderInRegistry(
    <svg>
      {list.map((shape) => (
        <ArcItem key={shape.id} shape={shape} selectable describedBy="" />
      ))}
    </svg>,
  );

  expect(registry.elementsOf({ type: "arc", id: "input" })).toEqual([
    container.querySelector("[data-id=input]"),
  ]);
});
