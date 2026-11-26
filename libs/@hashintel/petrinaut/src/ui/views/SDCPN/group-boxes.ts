/**
 * Where the groups of a net are drawn. A group stores no position and no
 * size: an open group is the frame around what it holds, and a collapsed one
 * is a card at the centre of that frame. Which groups are collapsed is the
 * editor's to say: the document holds nothing of it.
 */

import type {
  GroupTree,
  GroupTreeNode,
  NodeDimensions,
} from "@hashintel/petrinaut-core";

type Point = { x: number; y: number };

/** A box on the canvas, by its centre, as every node of the scene is. */
export type CanvasBox = { position: Point; width: number; height: number };

/** The margin between a frame and what it holds. */
export const groupFramePadding = 20;

/** The band a frame keeps above what it holds, for its label. */
export const groupFrameHeaderHeight = 28;

/** The card a collapsed group is drawn as. */
export const collapsedGroupDimensions: NodeDimensions = {
  width: 200,
  height: 56,
};

export type GroupBox = CanvasBox & { collapsed: boolean };

type Extent = { minX: number; minY: number; maxX: number; maxY: number };

const extentOf = ({ position, width, height }: CanvasBox): Extent => ({
  minX: position.x - width / 2,
  minY: position.y - height / 2,
  maxX: position.x + width / 2,
  maxY: position.y + height / 2,
});

const boxOf = ({ minX, minY, maxX, maxY }: Extent): CanvasBox => ({
  position: { x: (minX + maxX) / 2, y: (minY + maxY) / 2 },
  width: maxX - minX,
  height: maxY - minY,
});

const unionOf = (extents: readonly Extent[]): Extent | null => {
  const [first, ...rest] = extents;
  if (first === undefined) {
    return null;
  }
  const union = { ...first };
  for (const extent of rest) {
    union.minX = Math.min(union.minX, extent.minX);
    union.minY = Math.min(union.minY, extent.minY);
    union.maxX = Math.max(union.maxX, extent.maxX);
    union.maxY = Math.max(union.maxY, extent.maxY);
  }
  return union;
};

const frameAround = (held: Extent): Extent => ({
  minX: held.minX - groupFramePadding,
  minY: held.minY - groupFramePadding - groupFrameHeaderHeight,
  maxX: held.maxX + groupFramePadding,
  maxY: held.maxY + groupFramePadding,
});

const cardAt = (held: Extent): Extent =>
  extentOf({ ...collapsedGroupDimensions, position: boxOf(held).position });

/**
 * The box of every group the canvas draws, by group id: the groups that hold
 * a node and are not inside a collapsed group. `boxOfNode` gives the box a
 * node of the net is drawn in, hidden or not, and `collapsedIds` names the
 * collapsed groups.
 *
 * A frame holds the boxes of its nodes and of the groups in it, as those are
 * drawn. A collapsed group takes the centre of the frame it would open to,
 * so collapsing a group and opening it leaves everything else where it was.
 */
export const groupBoxes = (
  tree: GroupTree,
  boxOfNode: (id: string) => CanvasBox | undefined,
  collapsedIds: ReadonlySet<string>,
): Map<string, GroupBox> => {
  const boxes = new Map<string, GroupBox>();

  const draw = (node: GroupTreeNode, hidden: boolean): Extent | null => {
    const collapsed = collapsedIds.has(node.group.id);
    const held = unionOf([
      ...node.nodes.flatMap(({ id }) => {
        const box = boxOfNode(id);
        return box ? [extentOf(box)] : [];
      }),
      ...node.groups.flatMap(
        (nested) => draw(nested, hidden || collapsed) ?? [],
      ),
    ]);
    if (held === null) {
      return null;
    }
    const drawn = collapsed ? cardAt(held) : frameAround(held);
    if (!hidden) {
      boxes.set(node.group.id, { ...boxOf(drawn), collapsed });
    }
    return drawn;
  };

  for (const root of tree.roots) {
    draw(root, false);
  }
  return boxes;
};
