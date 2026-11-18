/**
 * The renderer-agnostic picture of the net: the nodes and arcs any canvas
 * renderer draws, carrying the interaction state that changes how they look.
 * Time-varying simulation state (token counts, firings) stays out of it, so a
 * playback frame never rebuilds the scene; renderers read it from the
 * execution frame source.
 */

import {
  componentKey,
  effectivePortDirections,
  resolveImplementation,
  generateArcId,
  getArcEndpoint,
  getArcEndpointKey,
  getArcEndpointNodeId,
  getComponentInstanceHeight,
  getEffectiveTransitionLambdaType,
  getTransitionLogicAvailability,
  indexById,
  indexDocument,
} from "@hashintel/petrinaut-core";

import { attachment, layOutJunction, meanOf } from "./fusion-junction-layout";
import {
  fusionJunctionId,
  fusionLinks,
  type FusionStatus,
} from "./fusion-links";
import { arcStrokeColor } from "./styles/type-colors";

import type { ActiveNetDefinition } from "../../../react/state/active-net-context";
import type { DraggingStateByNodeId } from "../../../react/state/editor-context";
import type {
  CanvasArcFocus,
  CanvasFocus,
  CanvasNodeFocus,
} from "./canvas-focus";
import type {
  ArcEndpoint,
  ComponentReference,
  FusionMember,
  InputArcType,
  PetrinautExtensionSettings,
  PortDirection,
  ProblemSeverity,
  ResolvedLibraries,
  RenderNodeDimensions,
  SDCPN,
  Component,
} from "@hashintel/petrinaut-core";

export type CanvasPoint = { x: number; y: number };

/** A side of a node, where a line attaches to it. */
export type CanvasSide = "left" | "right";

/**
 * The side a port of this direction shows its pin on: tokens come in on the
 * left and go out on the right. `null` for a port that works both ways,
 * which has a pin on each.
 */
export const portSide = (direction: PortDirection): CanvasSide | null =>
  direction === "in" ? "left" : direction === "out" ? "right" : null;

type CanvasNodeBase = {
  id: string;
  /**
   * Centre of the node in scene coordinates. Follows the drag preview while
   * the node is being dragged, and the committed position otherwise.
   */
  position: CanvasPoint;
  width: number;
  height: number;
  label: string;
  dragging: boolean;
  selected: boolean;
  hovered: boolean;
  /** Where this node stands relative to the focused item. */
  focus: CanvasNodeFocus;
};

export type CanvasPlaceNode = CanvasNodeBase & {
  kind: "place";
  /** The direction of the port this place is, `null` for a plain place. */
  portDirection: PortDirection | null;
  dynamicsEnabled: boolean;
  hasColorType: boolean;
  /** Whether the place defines custom visualizer code. */
  hasVisualizer: boolean;
  /** Whether its visualizer stays open without a hover. */
  visualizerKeptOpen: boolean;
  visualizerActive: boolean;
  /** Display colour of the place's token type, when it has one. */
  typeColor: string | undefined;
};

export type CanvasTransitionNode = CanvasNodeBase & {
  kind: "transition";
  lambdaType: "none" | "predicate" | "stochastic";
};

export type CanvasPort = {
  id: string;
  name: string;
  /** Which way tokens cross the port, as the component declares or uses it. */
  direction: PortDirection;
  /** Display colour of the port's token type, when it has one. */
  typeColor: string | undefined;
  /**
   * The sides of the card a line reaches the port from. A side the port's
   * direction leaves bare draws a wire end where a line lands on it.
   */
  reached: { left: boolean; right: boolean };
};

/**
 * What an instance runs: its component, or the implementation bound to the
 * interface it points at, `null` while nothing is bound. `unresolved` when
 * its component cannot be read: one the document no longer has, or one of an
 * import that failed.
 */
export type CanvasInstanceBinding =
  | { kind: "component" }
  | { kind: "interface"; implementationName: string | null }
  | { kind: "unresolved" };

/** A component with more ports than this starts folded, its ports behind a toggle. */
const foldThreshold = 4;

export type CanvasComponentInstanceNode = CanvasNodeBase & {
  kind: "componentInstance";
  /** The name of what the instance points at: a component or an interface. */
  componentName: string;
  binding: CanvasInstanceBinding;
  /** The component's icon as SVG markup, or `null` for the default glyph. */
  icon: string | null;
  /** The component's colour, or `null` for the default. */
  color: string | null;
  ports: CanvasPort[];
  /** Whether the card can fold its ports away: it has more than the threshold. */
  foldable: boolean;
  /** Whether the ports show in rows, or fold into the card's base height. */
  unfolded: boolean;
  /**
   * How far the card's centre sits below the position the document holds for
   * it. A foldable card unfolds downward, its header staying where it is, so
   * unfolding moves its centre by half of what it grew.
   */
  anchorOffset: number;
};

export type CanvasNode =
  | CanvasPlaceNode
  | CanvasTransitionNode
  | CanvasComponentInstanceNode;

export type CanvasNodeKind = CanvasNode["kind"];

/** The two nodes a line on the canvas joins. */
export type CanvasLinkEnds = {
  sourceId: string;
  targetId: string;
  /** The port place at either end when that end is a component instance. */
  sourcePortId: string | null;
  targetPortId: string | null;
};

export type CanvasLinkEndName = "source" | "target";

/** One end of a line: its node, and the port when the node is a component instance. */
export type CanvasLinkEnd = { nodeId: string; portId: string | null };

export const linkEnd = (
  link: CanvasLinkEnds,
  name: CanvasLinkEndName,
): CanvasLinkEnd =>
  name === "source"
    ? { nodeId: link.sourceId, portId: link.sourcePortId }
    : { nodeId: link.targetId, portId: link.targetPortId };

export type CanvasArc = CanvasLinkEnds & {
  id: string;
  kind: InputArcType;
  weight: number;
  /** The transition whose firings animate this arc. */
  transitionId: string;
  /** Stroke colour before the focus role recolours it. */
  color: string;
  selected: boolean;
  /** Where this arc stands relative to the focused item. */
  focus: CanvasArcFocus;
};

/**
 * One line of a fusion. A fusion of two draws one link between its members.
 * A larger one draws a link to each member from the point where they meet:
 * its anchor place, or its junction when it joins ports alone. Every link
 * selects and hovers the fusion as a whole. A fusion link has no direction:
 * its source is the end it leaves by the right-hand side, or the one further
 * left of two ends that attach on the same side.
 */
export type CanvasFusionLink = CanvasLinkEnds & {
  /** Unique per link: the fusion id and the member the link leads to. */
  id: string;
  fusionId: string;
  /** The fusion's name. */
  name: string;
  /**
   * Whether the name shows: while the fusion itself is selected or under
   * the pointer, and not while a neighbour's focus merely lights it.
   */
  named: boolean;
  selected: boolean;
  /** The worst of the fusion's problems, or `null` when it has none. */
  severity: ProblemSeverity | null;
  focus: CanvasArcFocus;
  /**
   * Whether the link carries the fusion's dot at its middle: a fusion of two
   * ports has no place of the net and no junction to stand for it.
   */
  knot: boolean;
  /**
   * Where this link meets the fusion's others: at the anchor place, or at
   * the junction. That end stays put, and the other can be picked up and
   * dropped elsewhere. `null` on the one link of a fusion of two, whose
   * ends can both be picked up.
   */
  meetsAt: { end: CanvasLinkEndName; kind: "anchor" | "junction" } | null;
  /**
   * The side of its node each end attaches on. A port that only takes tokens
   * in is reached on its left and one that only gives them out on its right,
   * wherever the other end is. A port that works both ways and a place are
   * reached on the side that faces the other end.
   */
  sourceSide: CanvasSide;
  targetSide: CanvasSide;
};

/**
 * Where the links of a fusion of more than two ports and no place meet: a
 * dot between the nodes it joins. Its lines read left to right: out of the
 * right-hand side of some nodes, through the dot, into the left-hand side of
 * the others. It stands for the fusion: it wears the fusion's name and
 * problems, and selects and hovers it.
 */
export type CanvasFusionJunction = {
  kind: "fusionJunction";
  /** The id of the dot on the canvas; the fusion's own id is `fusionId`. */
  id: string;
  fusionId: string;
  position: CanvasPoint;
  /**
   * The way every line of the fusion runs where it crosses the dot, as a
   * unit vector. The lines that come in and the ones that go out share it,
   * so they merge and part without a corner.
   */
  heading: CanvasPoint;
  name: string;
  /** Whether the name shows: see `CanvasFusionLink.named`. */
  named: boolean;
  selected: boolean;
  severity: ProblemSeverity | null;
  focus: CanvasArcFocus;
};

export type CanvasScene = {
  nodes: CanvasNode[];
  arcs: CanvasArc[];
  fusions: CanvasFusionLink[];
  junctions: CanvasFusionJunction[];
  dimensions: RenderNodeDimensions;
  /**
   * Whether anything is focused. Drives the muting of everything outside the
   * neighbourhood from the pane, so a hover leaves the other items untouched.
   */
  focusActive: boolean;
};

export type CanvasSceneInput = {
  net: ActiveNetDefinition;
  /** The whole document, for component lookups. */
  sdcpn: SDCPN;
  /** The libraries the document's imports resolved to. */
  libraries: ResolvedLibraries;
  /** The worst problem of each of the net's fusions. */
  fusionStatuses: ReadonlyMap<string, FusionStatus>;
  extensions: PetrinautExtensionSettings;
  dimensions: RenderNodeDimensions;
  draggingStateByNodeId: DraggingStateByNodeId;
  isSelected: (id: string) => boolean;
  /** The node or fusion under the pointer, once the hover has settled. */
  hoveredId: string | null;
  focus: CanvasFocus;
  /** Places whose state visualizer stays open without a hover. */
  keptOpenVisualizerIds: ReadonlySet<string>;
  activeVisualizerIds?: ReadonlySet<string>;
  /** The foldable instances whose ports are unfolded. */
  unfoldedInstanceIds: ReadonlySet<string>;
};

const positionOf = (
  item: { id: string; x: number; y: number },
  draggingStateByNodeId: DraggingStateByNodeId,
): { position: CanvasPoint; dragging: boolean } => {
  const draggingState = draggingStateByNodeId[item.id];
  return draggingState?.dragging
    ? { position: draggingState.position, dragging: true }
    : { position: { x: item.x, y: item.y }, dragging: false };
};

const portIdOf = (endpoint: ArcEndpoint): string | null =>
  endpoint.kind === "componentPort" ? endpoint.portPlaceId : null;

/** The port of a component instance's card that `portId` names. */
type PortLookup = (
  instanceId: string,
  portId: string | null,
) => CanvasPort | undefined;

/** One end of a fusion link and the side of its node it attaches on. */
type SidedEnd = CanvasLinkEnd & { side: CanvasSide };

const buildFusion = ({
  fusion,
  status,
  nodes,
  nodesById,
  portOf,
  selected,
  hovered,
  focus,
}: {
  fusion: ActiveNetDefinition["fusions"][number];
  status: FusionStatus | undefined;
  nodes: readonly CanvasNode[];
  nodesById: ReadonlyMap<string, CanvasNode>;
  portOf: PortLookup;
  selected: boolean;
  hovered: boolean;
  focus: CanvasFocus;
}): { links: CanvasFusionLink[]; junction: CanvasFusionJunction | null } => {
  const nodeOf = (member: FusionMember) =>
    nodesById.get(getArcEndpointNodeId(member));
  const centreX = (member: FusionMember) => nodeOf(member)?.position.x ?? 0;
  /**
   * A member as the end of a line that runs towards `x`. It attaches on the
   * side its port's direction gives it, else on the side that faces `x`.
   */
  const endOf = (member: FusionMember, x: number): SidedEnd => {
    const nodeId = getArcEndpointNodeId(member);
    const portId = portIdOf(member);
    const port = portOf(nodeId, portId);
    return {
      nodeId,
      portId,
      side:
        (port ? portSide(port.direction) : null) ??
        (centreX(member) <= x ? "right" : "left"),
    };
  };
  /** What every link of the fusion, and its junction, take from it. */
  const ofFusion = {
    fusionId: fusion.id,
    name: fusion.name,
    named: selected || hovered,
    selected,
    severity: status?.severity ?? null,
  };
  const linkBetween = (id: string, source: SidedEnd, target: SidedEnd) => ({
    id,
    focus: focus.arcFocus(id),
    ...ofFusion,
    sourceId: source.nodeId,
    sourcePortId: source.portId,
    sourceSide: source.side,
    targetId: target.nodeId,
    targetPortId: target.portId,
    targetSide: target.side,
  });

  const links = fusionLinks(fusion);
  const spokes = links.flatMap(({ id, member, from }) => {
    const node = nodeOf(member);
    return from === null && node ? [{ id, member, node }] : [];
  });
  const firstSpoke = spokes[0];

  if (firstSpoke) {
    // A port that works both ways turns to the middle of the nodes joined.
    const middle = meanOf(spokes.map(({ node }) => node.position));
    const ends = spokes.map(({ id, member, node }) => ({
      id,
      node,
      end: endOf(member, middle.x),
    }));
    const attachedOn = (side: CanvasSide) =>
      ends.flatMap(({ node, end }) =>
        end.side === side ? [attachment(node, side)] : [],
      );
    const junction: CanvasFusionJunction = {
      kind: "fusionJunction",
      id: fusionJunctionId(fusion.id),
      ...layOutJunction(attachedOn("right"), attachedOn("left"), nodes),
      // The junction is lit with its links, which are lit together.
      focus: focus.arcFocus(firstSpoke.id),
      ...ofFusion,
    };
    return {
      junction,
      links: ends.map(({ id, end }): CanvasFusionLink => {
        // A line out of a right-hand side runs into the junction, and a line
        // into a left-hand side runs out of it.
        const intoJunction = end.side === "right";
        const atJunction: SidedEnd = {
          nodeId: junction.id,
          portId: null,
          side: intoJunction ? "left" : "right",
        };
        return {
          ...(intoJunction
            ? linkBetween(id, end, atJunction)
            : linkBetween(id, atJunction, end)),
          knot: false,
          meetsAt: {
            end: intoJunction ? "target" : "source",
            kind: "junction",
          },
        };
      }),
    };
  }

  // The links of a fusion of more than two meet at its anchor.
  const meetAtHub = links.length > 1;
  return {
    junction: null,
    links: links.flatMap(({ id, member, from }): CanvasFusionLink[] => {
      if (from === null) {
        return [];
      }
      const memberEnd = endOf(member, centreX(from));
      const fromEnd = endOf(from, centreX(member));
      // The line leaves the end that attaches on its right. Of two ends
      // that attach on the same side, it leaves the one further left.
      const hubEnd =
        memberEnd.side === fromEnd.side
          ? centreX(member) < centreX(from)
            ? "target"
            : "source"
          : fromEnd.side === "right"
            ? "source"
            : "target";
      const [source, target] =
        hubEnd === "source" ? [fromEnd, memberEnd] : [memberEnd, fromEnd];
      return [
        {
          ...linkBetween(id, source, target),
          // With a place among the two, the place stands for the fusion.
          knot: !meetAtHub && source.portId !== null && target.portId !== null,
          meetsAt: meetAtHub ? { end: hubEnd, kind: "anchor" } : null,
        },
      ];
    }),
  };
};

/** What a port shows on every instance of its component. */
type SharedPort = Omit<CanvasPort, "reached">;

export const buildCanvasScene = ({
  net,
  sdcpn,
  libraries,
  fusionStatuses,
  extensions,
  dimensions,
  draggingStateByNodeId,
  isSelected,
  hoveredId,
  focus,
  keptOpenVisualizerIds,
  activeVisualizerIds,
  unfoldedInstanceIds,
}: CanvasSceneInput): CanvasScene => {
  const interaction = (id: string) => ({
    selected: isSelected(id),
    hovered: hoveredId === id,
    focus: focus.nodeFocus(id),
  });

  /** The token type `colorId` names among those of the net that holds it. */
  const typeIn = (
    scope: Pick<ActiveNetDefinition, "types">,
    colorId: string | null,
  ) =>
    extensions.colors && colorId
      ? scope.types.find((type) => type.id === colorId)
      : undefined;

  const nodes: CanvasNode[] = [];

  // The net's arcs are read once for the directions of all its own ports.
  const ownPortDirections = effectivePortDirections(net);

  for (const place of net.places) {
    const placeType = typeIn(net, place.colorId);
    nodes.push({
      kind: "place",
      id: place.id,
      label: place.name,
      ...dimensions.place,
      ...positionOf(place, draggingStateByNodeId),
      ...interaction(place.id),
      portDirection: place.isPort
        ? (ownPortDirections.get(place.id) ?? "inout")
        : null,
      dynamicsEnabled:
        extensions.colors && extensions.dynamics && place.dynamicsEnabled,
      hasColorType: (placeType?.elements.length ?? 0) > 0,
      hasVisualizer: place.visualizerCode !== undefined,
      visualizerKeptOpen: keptOpenVisualizerIds.has(place.id),
      visualizerActive: activeVisualizerIds?.has(place.id) ?? false,
      typeColor: placeType?.displayColor,
    });
  }

  for (const transition of net.transitions) {
    const logicAvailability = getTransitionLogicAvailability(
      transition,
      sdcpn,
      extensions,
      net,
      libraries,
    );
    nodes.push({
      kind: "transition",
      id: transition.id,
      label: transition.name,
      ...dimensions.transition,
      ...positionOf(transition, draggingStateByNodeId),
      ...interaction(transition.id),
      lambdaType: logicAvailability.lambda
        ? getEffectiveTransitionLambdaType(transition, logicAvailability)
        : "none",
    });
  }

  // What a component's ports show on every instance is worked out once,
  // however many instances of it the net holds: its arcs are read once for
  // their directions, and its token types are looked up by id for their
  // colours.
  const portsByComponent = new Map<string, readonly SharedPort[]>();
  const portsOf = (
    reference: ComponentReference,
    component: Component,
  ): readonly SharedPort[] => {
    const key = componentKey(reference);
    const known = portsByComponent.get(key);
    if (known) {
      return known;
    }
    const directions = effectivePortDirections(component);
    const types = indexById(component.types);
    const ports = component.places
      .filter((place) => place.isPort)
      .map((place) => ({
        id: place.id,
        name: place.name,
        direction: directions.get(place.id) ?? "inout",
        typeColor:
          extensions.colors && place.colorId
            ? types.get(place.colorId)?.displayColor
            : undefined,
      }));
    portsByComponent.set(key, ports);
    return ports;
  };

  // The document's components and defaults, read once for every instance.
  const index =
    net.componentInstances.length > 0 ? indexDocument(sdcpn) : undefined;

  // The ports of each instance by id, for the lines that end at one.
  const portsByInstanceId = new Map<string, ReadonlyMap<string, CanvasPort>>();
  const portOf: PortLookup = (instanceId, portId) =>
    portId === null
      ? undefined
      : portsByInstanceId.get(instanceId)?.get(portId);

  for (const instance of net.componentInstances) {
    const resolved = resolveImplementation(sdcpn, instance, libraries, index);
    // The component the instance points at: the ports it shows are that one's,
    // whichever implementation runs behind them.
    const component =
      resolved?.kind === "component" ? resolved.component : resolved?.interface;
    const ports: CanvasPort[] = component
      ? portsOf(instance.component, component).map((port) => ({
          ...port,
          reached: { left: false, right: false },
        }))
      : [];
    portsByInstanceId.set(instance.id, indexById(ports));
    const running =
      resolved?.kind === "bound" ? resolved.implementation : undefined;
    const binding: CanvasInstanceBinding =
      resolved === null
        ? { kind: "unresolved" }
        : resolved.kind === "component"
          ? { kind: "component" }
          : { kind: "interface", implementationName: running?.name ?? null };
    const foldable = ports.length > foldThreshold;
    const unfolded = !foldable || unfoldedInstanceIds.has(instance.id);
    const foldedHeight = dimensions.componentInstance.height;
    const height = unfolded
      ? getComponentInstanceHeight(dimensions, ports.length)
      : foldedHeight;
    const anchorOffset = foldable ? (height - foldedHeight) / 2 : 0;
    const { position, dragging } = positionOf(instance, draggingStateByNodeId);
    nodes.push({
      kind: "componentInstance",
      id: instance.id,
      label: instance.name,
      width: dimensions.componentInstance.width,
      height,
      position: { x: position.x, y: position.y + anchorOffset },
      dragging,
      anchorOffset,
      ...interaction(instance.id),
      // A component of an import that cannot be read goes by its id there.
      componentName:
        component?.name ??
        (instance.component.from === undefined
          ? "Unknown component"
          : instance.component.id),
      binding,
      // The card wears what runs: an implementation's icon and colour come
      // before those of the interface it stands in for.
      icon: running?.iconSvg ?? component?.iconSvg ?? null,
      color: running?.displayColor ?? component?.displayColor ?? null,
      ports,
      foldable,
      unfolded,
    });
  }

  const nodesById = new Map(nodes.map((node) => [node.id, node]));

  /** The colour of the token type the place at an arc's end holds. */
  const endpointColor = (endpoint: ArcEndpoint): string | undefined => {
    const node = nodesById.get(getArcEndpointNodeId(endpoint));
    if (endpoint.kind === "place") {
      return node?.kind === "place" ? node.typeColor : undefined;
    }
    return portOf(endpoint.componentInstanceId, endpoint.portPlaceId)
      ?.typeColor;
  };

  const arcs: CanvasArc[] = [];

  for (const transition of net.transitions) {
    for (const inputArc of transition.inputArcs) {
      const endpoint = getArcEndpoint(inputArc);
      const id = generateArcId({
        inputId: getArcEndpointKey(endpoint),
        outputId: transition.id,
      });
      arcs.push({
        id,
        kind: inputArc.type,
        weight: inputArc.weight,
        sourceId: getArcEndpointNodeId(endpoint),
        targetId: transition.id,
        sourcePortId: portIdOf(endpoint),
        targetPortId: null,
        transitionId: transition.id,
        color: arcStrokeColor(endpointColor(endpoint)),
        selected: isSelected(id),
        focus: focus.arcFocus(id),
      });
    }

    for (const outputArc of transition.outputArcs) {
      const endpoint = getArcEndpoint(outputArc);
      const id = generateArcId({
        inputId: transition.id,
        outputId: getArcEndpointKey(endpoint),
      });
      arcs.push({
        id,
        kind: "standard",
        weight: outputArc.weight,
        sourceId: transition.id,
        targetId: getArcEndpointNodeId(endpoint),
        sourcePortId: null,
        targetPortId: portIdOf(endpoint),
        transitionId: transition.id,
        color: arcStrokeColor(endpointColor(endpoint)),
        selected: isSelected(id),
        focus: focus.arcFocus(id),
      });
    }
  }

  const drawnFusions = net.fusions.map((fusion) =>
    buildFusion({
      fusion,
      status: fusionStatuses.get(fusion.id),
      nodes,
      nodesById,
      portOf,
      selected: isSelected(fusion.id),
      hovered: hoveredId === fusion.id,
      focus,
    }),
  );
  const fusions = drawnFusions.flatMap(({ links }) => links);

  // An arc leaves its source by the right-hand side and reaches its target
  // on the left-hand side. A fusion link says which side each end is on.
  const markReached = ({ nodeId, portId }: CanvasLinkEnd, side: CanvasSide) => {
    const port = portOf(nodeId, portId);
    if (port) {
      port.reached[side] = true;
    }
  };
  for (const arc of arcs) {
    markReached(linkEnd(arc, "source"), "right");
    markReached(linkEnd(arc, "target"), "left");
  }
  for (const link of fusions) {
    markReached(linkEnd(link, "source"), link.sourceSide);
    markReached(linkEnd(link, "target"), link.targetSide);
  }

  return {
    nodes,
    arcs,
    fusions,
    junctions: drawnFusions.flatMap(({ junction }) => junction ?? []),
    dimensions,
    focusActive: focus.active,
  };
};
