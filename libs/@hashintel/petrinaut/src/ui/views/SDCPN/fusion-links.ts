/**
 * How a fusion is drawn and edited: one link from its hub, the anchor place
 * or the first member, to each other member, and what a drag does to the
 * net's fusions, whether it joins two places or moves the end of a link.
 * Shared by the scene that draws the links, the focus index that looks them
 * up and the interactions that make them.
 */

import {
  arcEndpointsEqual,
  checkFusion,
  findFusionWithAnyMember,
  findFusionWithMember,
  fusionAnchor,
  fusionCheckPass,
  fusionHub,
  fusionKey,
  getArcEndpointKey,
} from "@hashintel/petrinaut-core";

import type { ActiveNetDefinition } from "../../../react/document/active-net-context";
import type {
  Fusion,
  FusionMember,
  ProblemSeverity,
  ResolvedLibraries,
  SDCPN,
} from "@hashintel/petrinaut-core";

/** One link of a fusion: from its hub to another of its members. */
type FusionLink = {
  /** Unique per link; the fusion itself is selected by its `fusionKey`. */
  id: string;
  hub: FusionMember;
  member: FusionMember;
};

export const fusionLinks = (fusion: Fusion): FusionLink[] => {
  const hub = fusionHub(fusion);
  if (hub === undefined) {
    return [];
  }
  const key = fusionKey(fusion);
  return fusion.members
    .filter((member) => member !== hub)
    .map((member) => ({
      id: `fusion:${key}:${getArcEndpointKey(member)}`,
      hub,
      member,
    }));
};

const severitiesWorstFirst: ProblemSeverity[] = ["error", "warning", "info"];

/** The worst problem of every fusion of `net`, by `fusionKey`; `null` for none. */
export const fusionSeverities = (
  sdcpn: SDCPN,
  net: ActiveNetDefinition,
  activeComponentId: string | null,
  libraries?: ResolvedLibraries,
): Map<string, ProblemSeverity | null> => {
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
        fusionKey(fusion),
        severitiesWorstFirst.find((severity) =>
          problems.some((problem) => problem.severity === severity),
        ) ?? null,
      ];
    }),
  );
};

/** What joining two places by a drag does to the net's fusions. */
type FusionPlan =
  /** The fused place would be two places of this net, and it holds one at most. */
  | { kind: "refused" }
  /**
   * The two become one fusion: the one either belongs to, which takes the
   * other's in when both have one, else a new one. `key` is the `fusionKey`
   * of the fusion that results.
   */
  | { kind: "fuse"; members: [FusionMember, FusionMember]; key: string };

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
  const members: [FusionMember, FusionMember] = [first, second];
  // `addFusion` keeps the first fusion of the net that holds either, and a
  // fusion keeps its first member when others join it.
  const kept = findFusionWithAnyMember(net, members) ?? { members };
  return { kind: "fuse", members, key: fusionKey(kept) };
};

/**
 * The `fusionKey` a fusion has once `member` has left it, or `null` when it
 * then holds fewer than two members: `removeFusion` removes such a fusion.
 */
export const fusionKeyWithout = (
  fusion: Pick<Fusion, "members">,
  member: FusionMember,
): string | null => {
  const staying = fusion.members.filter(
    (held) => !arcEndpointsEqual(held, member),
  );
  return staying.length < 2 ? null : fusionKey({ members: staying });
};

/** What picking up a member's end of a fusion and dropping it elsewhere does. */
export type RewirePlan =
  /** Dropped on a member of the same fusion: there is nothing to move. */
  | { kind: "none" }
  /** The fused place would be two places of this net, and it holds one at most. */
  | { kind: "refused" }
  /**
   * Dropped on the empty canvas: the member leaves the fusion. `key` is the
   * `fusionKey` of what stays, `null` when the fusion goes with the member.
   */
  | { kind: "detach"; member: FusionMember; key: string | null }
  /**
   * The fusion moves from the member to where it was dropped. `key` is its
   * `fusionKey` afterwards: the replacement takes the member's position.
   */
  | {
      kind: "replace";
      member: FusionMember;
      replacement: FusionMember;
      key: string;
    };

export const planRewire = (
  net: Pick<ActiveNetDefinition, "fusions">,
  fusion: Fusion,
  member: FusionMember,
  /** The place or port the end was dropped on, `null` for the empty canvas. */
  replacement: FusionMember | null,
): RewirePlan => {
  if (replacement === null) {
    return { kind: "detach", member, key: fusionKeyWithout(fusion, member) };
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
  if (stayingAnchor && incomingAnchor) {
    return { kind: "refused" };
  }
  const moved = fusion.members.map((held) =>
    arcEndpointsEqual(held, member) ? replacement : held,
  );
  return {
    kind: "replace",
    member,
    replacement,
    key: fusionKey({ members: moved }),
  };
};
