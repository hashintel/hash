/**
 * @layerRoot core.layout
 * @role Computes node positions, dimensions, canvas geometry and the routing of arcs for a net, so neither auto-layout, viewport math nor arc routing requires the canvas
 */

export {
  type ArcCurve,
  arcEndAt,
  arcLastStretch,
  type ArcLine,
  type ArcPlacements,
  type ArcRoutingSettings,
  arcRoutingSettingRanges,
  arcTipGap,
  defaultArcRoutingSettings,
  getArcLine,
  placeArcEnds,
  type PlacedArc,
  type PlacedArcEnd,
  resolveArcRoutingSettings,
  type RoutedArc,
} from "./arc-routing";
export {
  calculateGraphLayout,
  type LayoutDimensions,
  type NodePosition,
} from "./calculate-graph-layout";
export {
  classicNodeDimensions,
  compactNodeDimensions,
  componentInstanceFooterHeight,
  componentInstanceHeaderHeight,
  getComponentInstanceHeight,
  layoutNodeDimensions,
  type NodeDimensions,
  type RenderNodeDimensions,
} from "./dimensions";
export {
  getBoundsOfCenteredBoxes,
  getMinZoomForBounds,
  type Point,
  type Rect,
  type Size,
  ZOOM_PADDING,
} from "./geometry";
export {
  type ArcEnd,
  type FixedEndpoint,
  getOutlineAttachment,
  type OutlineNode,
  sameEnd,
} from "./outline";
