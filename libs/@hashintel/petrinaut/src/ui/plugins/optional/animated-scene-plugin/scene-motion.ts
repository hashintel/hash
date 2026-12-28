/**
 * What moves in an animated scene: each node with a key, on its way from the
 * state it was in to the states that followed.
 *
 * A state says where every keyed node is. `follow` adds, for each of them,
 * one leg from where it was last told to go to where it is now, so a node
 * that is told to move again before it arrived covers each leg in turn. It
 * hurries while legs wait, by as many times as there are legs. `adjust`
 * takes in a state no firing led to, with no leg for it. `settle` forgets
 * the legs and shows a state as it is, and so does a state that leaves too
 * many of them waiting.
 *
 * Time is given, never read: `advance` lets seconds of the run pass, and
 * `scene` is what to draw then.
 */
import { blendPoses, posedNode, samePose } from "./pose";

import type { Ease } from "./language";
import type { Pose } from "./pose";
import type {
  SceneNode,
  VisualizerScene,
  VisualizerSceneOptions,
} from "./scene";

/** How long a change takes, and how it runs. */
export type Timing = {
  /** Seconds of the run. */
  duration: number;
  /** Seconds of the run before it starts. */
  delay: number;
  ease: Ease;
  /** How far the middle of the way is raised, in units of the scene. */
  arc: number;
};

/** A pose to come from or to go to, and how. */
export type Passage = { pose: Pose; timing: Timing };

/** What a `key` evaluates to when it names a node. */
export type SceneKey = string | number | bigint;

/** A node the code gave a key, in one state of the net. */
export type KeyedNode = {
  key: SceneKey;
  /** The node as the code wrote it, without the keyed nodes inside it. */
  node: SceneNode;
  /** Where it is, in the scene's own space. */
  pose: Pose;
  /** How it gets there from where it was. */
  move: Timing;
  /** Where it comes from when it is new. `null`: it is there at once. */
  enter: Passage | null;
  /**
   * Where it goes when a later state no longer holds it, given the
   * transitions that fired then. `null`: it is gone at once.
   */
  exit: (fired: readonly string[]) => Passage | null;
};

/** One state of the net, as an animated scene draws it. */
export type SceneState = {
  options: VisualizerSceneOptions;
  /** The nodes with no key, drawn as written in every frame. */
  fixed: readonly SceneNode[];
  /** The nodes with a key, in the order the code draws them. */
  keyed: readonly KeyedNode[];
};

type Leg = {
  /** Snapshot nodes before this leg, including legs already completed. */
  nodesBefore: number;
  from: Pose;
  to: Pose;
  /** The node to draw on the way, and once there. */
  node: SceneNode;
  timing: Timing;
  /** The way out: the node is gone once there. */
  leaving: boolean;
};

/** One keyed node over time: where it stands, and the legs it has yet to cover. */
type Track = {
  node: SceneNode;
  pose: Pose;
  legs: Leg[];
  /** Seconds of the run into the first leg, its delay included. */
  elapsed: number;
  /** Released once the departure has its pose and timing. */
  exit: KeyedNode["exit"] | null;
};

/** Each leg retains its node and all the unkeyed children it draws. */
export const maxQueuedNodes = 100_000;

const snapshotSize = (node: SceneNode): number => {
  let size = 1;
  if (node.kind === "group") {
    for (const child of node.children) {
      size += snapshotSize(child);
    }
  }
  return size;
};

// Only the last snapshot can change. Freeze its size into the next leg's
// offset when appending, so we never rescan the backlog.
const nodesThrough = (leg: Leg | undefined): number =>
  leg ? leg.nodesBefore + snapshotSize(leg.node) : 0;

const atOnce: Timing = { duration: 0, delay: 0, ease: "linear", arc: 0 };

const easings: Record<Ease, (progress: number) => number> = {
  linear: (progress) => progress,
  in: (progress) => progress ** 3,
  out: (progress) => 1 - (1 - progress) ** 3,
  inOut: (progress) =>
    progress < 0.5 ? 4 * progress ** 3 : 1 - (-2 * progress + 2) ** 3 / 2,
};

/** Where a track ends up once it has covered its legs. */
const destinationOf = (track: Track): { node: SceneNode; pose: Pose } => {
  const last = track.legs.at(-1);
  return last ? { node: last.node, pose: last.to } : track;
};

/** What a track shows now. */
const shownOf = (track: Track): { node: SceneNode; pose: Pose } => {
  const [leg] = track.legs;
  if (!leg) {
    return track;
  }
  const { duration, delay, ease, arc } = leg.timing;
  const since = track.elapsed - delay;
  const progress =
    duration > 0 ? Math.min(1, Math.max(0, since / duration)) : 0;
  return {
    node: leg.node,
    pose: blendPoses(leg.from, leg.to, easings[ease](progress), arc),
  };
};

/** Takes a node that was on its way out back in. */
const stay = (track: Track): void => {
  const last = track.legs.at(-1);
  if (!last?.leaving) {
    return;
  }
  if (track.legs.length > 1 || track.elapsed === 0) {
    // It had not set out.
    track.legs.pop();
  } else {
    // It is on its way: it goes on to where it was leaving for, and comes
    // back from there.
    last.leaving = false;
  }
};

export class SceneMotion {
  private state: Pick<SceneState, "options" | "fixed"> = {
    options: { navigation: "none", projection: "perspective" },
    fixed: [],
  };

  private readonly tracks = new Map<SceneKey, Track>();

  /** The options of the state last shown or followed. */
  get options(): VisualizerSceneOptions {
    return this.state.options;
  }

  /** The nodes with no key of that state: what stays where it is. */
  get fixed(): readonly SceneNode[] {
    return this.state.fixed;
  }

  /** Whether a node is still on its way. */
  get moving(): boolean {
    for (const track of this.tracks.values()) {
      if (track.legs.length > 0) {
        return true;
      }
    }
    return false;
  }

  /** Shows `state` as it is, and ends what was under way. */
  settle(state: SceneState): void {
    this.tracks.clear();
    this.adjust(state);
  }

  /**
   * Takes in a state that no firing led to, as when time passes in a net
   * with dynamics or the picture has another size: a node at rest is where
   * `state` has it, and one on its way goes there.
   */
  adjust(state: SceneState): void {
    this.state = state;
    const held = new Set(state.keyed.map(({ key }) => key));
    for (const [key, track] of this.tracks) {
      if (!held.has(key) && track.legs.at(-1)?.leaving !== true) {
        this.tracks.delete(key);
      }
    }
    for (const { key, node, pose, exit } of state.keyed) {
      const track = this.tracks.get(key);
      if (track) {
        stay(track);
      }
      const last = track?.legs.at(-1);
      if (track && last) {
        last.to = pose;
        last.node = node;
        track.exit = exit;
      } else {
        this.tracks.set(key, { node, pose, legs: [], elapsed: 0, exit });
      }
    }
    this.limitQueue(state);
  }

  /**
   * Makes `state` where every node is going, after what it was already
   * told. `fired` names the transitions whose firing produced the state.
   */
  follow(state: SceneState, fired: readonly string[]): void {
    this.state = state;
    const held = new Set(state.keyed.map(({ key }) => key));
    for (const [key, track] of this.tracks) {
      if (!held.has(key) && track.exit) {
        const { node, pose } = destinationOf(track);
        const passage = track.exit(fired);
        track.exit = null;
        track.legs.push({
          nodesBefore: nodesThrough(track.legs.at(-1)),
          from: pose,
          to: passage?.pose ?? pose,
          node,
          timing: passage?.timing ?? atOnce,
          leaving: true,
        });
      }
    }
    for (const { key, node, pose, move, enter, exit } of state.keyed) {
      const track = this.tracks.get(key);
      if (!track) {
        this.tracks.set(key, {
          node,
          pose: enter?.pose ?? pose,
          legs: enter
            ? [
                {
                  nodesBefore: 0,
                  from: enter.pose,
                  to: pose,
                  node,
                  timing: enter.timing,
                  leaving: false,
                },
              ]
            : [],
          elapsed: 0,
          exit,
        });
        continue;
      }
      stay(track);
      track.exit = exit;
      const last = track.legs.at(-1);
      const from = last?.to ?? track.pose;
      if (!samePose(from, pose)) {
        track.legs.push({
          nodesBefore: nodesThrough(last),
          from,
          to: pose,
          node,
          timing: move,
          leaving: false,
        });
      } else if (last) {
        // Only what is no number changed, such as a label's text.
        last.node = node;
      } else {
        track.node = node;
      }
    }
    // A leg that takes no time is covered before the next frame is drawn.
    this.advance(0);
    this.limitQueue(state);
  }

  private limitQueue(state: SceneState): void {
    let waiting = 0;
    for (const track of this.tracks.values()) {
      const [first] = track.legs;
      if (!first) {
        continue;
      }
      waiting += nodesThrough(track.legs.at(-1)) - first.nodesBefore;
      if (waiting > maxQueuedNodes) {
        this.settle(state);
        return;
      }
      // A moving track draws its first leg. Release the previous subtree.
      track.node = first.node;
    }
  }

  /** Lets `seconds` of the run pass. */
  advance(seconds: number): void {
    if (!(seconds >= 0)) {
      return;
    }
    for (const [key, track] of this.tracks) {
      let left = seconds;
      let [leg] = track.legs;
      while (leg) {
        // A node hurries while legs wait, by as many times as there are.
        const rate = track.legs.length;
        const rest =
          (leg.timing.delay + leg.timing.duration - track.elapsed) / rate;
        if (left < rest) {
          track.elapsed += left * rate;
          break;
        }
        left -= rest;
        track.legs.shift();
        track.elapsed = 0;
        track.node = track.legs[0]?.node ?? leg.node;
        track.pose = leg.to;
        if (leg.leaving) {
          this.tracks.delete(key);
          break;
        }
        [leg] = track.legs;
      }
    }
  }

  /** What to draw now: the nodes with no key, then each keyed node where it is. */
  scene(): VisualizerScene {
    const moved: SceneNode[] = [];
    for (const track of this.tracks.values()) {
      const { node, pose } = shownOf(track);
      moved.push(posedNode(node, pose));
    }
    return {
      options: this.state.options,
      nodes: [...this.state.fixed, ...moved],
    };
  }
}
