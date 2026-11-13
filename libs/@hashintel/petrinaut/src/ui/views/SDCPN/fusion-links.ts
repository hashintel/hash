/**
 * How a fusion is drawn and edited. A fusion of two is one link between its
 * members. A larger one meets at one point: its anchor, the place of the net
 * it holds, with a link to each port; or, when it joins ports alone, a
 * junction, a dot in their middle with a link to each. Also what a drag does
 * to the net's fusions, whether it joins two places or moves the end of a
 * link. Shared by the scene that draws the links, the focus index that looks
 * them up and the interactions that make them.
 */

import {
  arcEndpointsEqual,
  checkFusion,
  findFusionWithMember,
  fusionAnchor,
  fusionCheckPass,
  fusionHub,
  getArcEndpointKey,
} from "@hashintel/petrinaut-core";

import type { ActiveNetDefinition } from "../../../react/state/active-net-context";
import type {
  Fusion,
  FusionMember,
  ProblemSeverity,
  ResolvedLibraries,
  SDCPN,
} from "@hashintel/petrinaut-core";

/** One link of a fusion, leading to one of its members. */
export type FusionLink = {
  /** Unique per link; the fusion itself is selected by its own id. */
  id: string;
  member: FusionMember;
  /**
   * Where the link comes from: the anchor or, in a fusion of two ports, the
   * first of them; `null` for the junction of a larger fusion of ports.
   */
  from: FusionMember | null;
  /**
   * Whether the fusion's other links meet at that end. It then stays put:
   * only the member's end says which member the link stands for.
   */
  shared: boolean;
};

/** The id of the canvas node the links of a fusion of more than two meet at. */
export const fusionJunctionId = (fusionId: string): string =>
  `fusion-junction:${fusionId}`;

export const fusionLinks = (fusion: Fusion): FusionLink[] => {
  // A member listed twice is one member: the checks say so, and it draws once.
  const members = [
    ...new Map(
      fusion.members.map((member) => [getArcEndpointKey(member), member]),
    ).values(),
  ];
  const shared = members.length > 2;
  const linkTo = (member: FusionMember, from: FusionMember | null) => ({
    id: `fusion:${fusion.id}:${getArcEndpointKey(member)}`,
    member,
    from,
    shared,
  });
  // Ports alone, more than two: no member is the one the others are fused
  // with, so they meet at a junction.
  if (shared && !fusionAnchor({ members })) {
    return members.map((member) => linkTo(member, null));
  }
  const hub = fusionHub({ members });
  return hub === undefined
    ? []
    : members
        .filter((member) => member !== hub)
        .map((member) => linkTo(member, hub));
};

/** What the canvas shows of a fusion as a whole, beside its name. */
export type FusionStatus = {
  /** The worst of the fusion's problems, or `null` when it has none. */
  severity: ProblemSeverity | null;
};

const severitiesWorstFirst: ProblemSeverity[] = ["error", "warning", "info"];

/** The worst problem of every fusion of `net`, by fusion id. */
export const fusionStatuses = (
  sdcpn: SDCPN,
  net: ActiveNetDefinition,
  activeComponentId: string | null,
  libraries?: ResolvedLibraries,
): Map<string, FusionStatus> => {
  const pass = fusionCheckPass(sdcpn, libraries);
  return new Map(
    net.fusions.map((fusion) => {
      const problems = checkFusion(
        sdcpn,
        net,
        fusion,
        activeComponentId,
        libraries,
        pass,
      );
      return [
        fusion.id,
        {
          severity:
            severitiesWorstFirst.find((severity) =>
              problems.some((problem) => problem.severity === severity),
            ) ?? null,
        },
      ];
    }),
  );
};

/** What joining two places by a drag does to the net's fusions. */
export type FusionPlan =
  /** The fused place would be two places of this net, and it holds one at most. */
  | { kind: "refused" }
  /**
   * One end belongs to a fusion: `member` joins it. When `member` is in a
   * fusion too, the mutation merges that one in; the first end's fusion is
   * the one kept.
   */
  | { kind: "join"; fusionId: string; member: FusionMember }
  | { kind: "new"; members: [FusionMember, FusionMember] };

/**
 * The place of the net a member is fused with or is: the member itself, else
 * the anchor of the fusion that holds it.
 */
const anchorOf = (member: FusionMember, fusion: Fusion | undefined) =>
  member.kind === "place" ? member : fusion && fusionAnchor(fusion);

export const planFusion = (
  net: Pick<ActiveNetDefinition, "fusions">,
  first: FusionMember,
  second: FusionMember,
): FusionPlan => {
  const firstFusion = findFusionWithMember(net, first);
  const secondFusion = findFusionWithMember(net, second);
  const firstAnchor = anchorOf(first, firstFusion);
  const secondAnchor = anchorOf(second, secondFusion);
  if (
    firstAnchor &&
    secondAnchor &&
    firstAnchor.placeId !== secondAnchor.placeId
  ) {
    return { kind: "refused" };
  }
  if (firstFusion) {
    return { kind: "join", fusionId: firstFusion.id, member: second };
  }
  if (secondFusion) {
    return { kind: "join", fusionId: secondFusion.id, member: first };
  }
  return { kind: "new", members: [first, second] };
};

/** What picking up a member's end of a fusion and dropping it elsewhere does. */
export type RewirePlan =
  /** Dropped on a member of the same fusion: there is nothing to move. */
  | { kind: "none" }
  /** The fused place would be two places of this net, and it holds one at most. */
  | { kind: "refused" }
  /** Dropped on the empty canvas: the member leaves the fusion. */
  | { kind: "detach"; fusionId: string; member: FusionMember }
  /** The fusion moves from the member to where it was dropped. */
  | {
      kind: "replace";
      fusionId: string;
      member: FusionMember;
      replacement: FusionMember;
    };

export const planRewire = (
  net: Pick<ActiveNetDefinition, "fusions">,
  fusion: Fusion,
  member: FusionMember,
  /** The place or port the end was dropped on, `null` for the empty canvas. */
  replacement: FusionMember | null,
): RewirePlan => {
  if (replacement === null) {
    return { kind: "detach", fusionId: fusion.id, member };
  }
  if (fusion.members.some((held) => arcEndpointsEqual(held, replacement))) {
    return { kind: "none" };
  }
  const staying = fusion.members.filter(
    (held) => !arcEndpointsEqual(held, member),
  );
  const stayingAnchor = fusionAnchor({ members: staying });
  const incomingAnchor = anchorOf(
    replacement,
    findFusionWithMember(net, replacement),
  );
  return stayingAnchor && incomingAnchor
    ? { kind: "refused" }
    : { kind: "replace", fusionId: fusion.id, member, replacement };
};
