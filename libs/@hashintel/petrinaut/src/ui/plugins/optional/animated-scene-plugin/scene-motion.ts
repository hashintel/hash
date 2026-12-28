/**
 * What moves in an animated scene: each node with a key, on its way from the
 * state it was in to the states that followed.
 *
 * A state says where every keyed node is. `follow` sends each of them from
 * where it is drawn to where it is now. A node that is told to move again
 * before it arrived is cut where it is, and goes on from there to its new
 * place: it does not reach the place it was on its way to, and it does not
 * ease into the new move or wait its delay again, since it is moving
 * already. One still waiting keeps the time it has waited. `drift` takes a
 * state that time alone made of the one before, and cuts nothing: every node
 * is carried along by as much as its place changed. `settle` ends every move
 * and shows a state as it is.
 *
 * Time is given, never read: `advance` lets seconds of the run pass, and
 * `scene` is what to draw then.
 */
import { blendPoses, posedNode, samePose, shiftPose } from "./pose";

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
  from: Pose;
  to: Pose;
  /** The node to draw on the way, and once there. */
  node: SceneNode;
  timing: Timing;
  /** A second redirect in the same draw sees zero elapsed time. */
  continued: boolean;
  /** The way out: the node is gone once there. */
  leaving: boolean;
};

/** One keyed node over time: where it stands, and the leg it is on. */
type Track = {
  node: SceneNode;
  pose: Pose;
  /** `null` for a node at rest. */
  leg: Leg | null;
  /** Seconds of the run into the leg, its delay included. */
  elapsed: number;
  /** Released once the departure has its pose and timing. */
  exit: KeyedNode["exit"] | null;
};

// A run can keep introducing new keys faster than old ones finish leaving.
const maxExitingNodes = 100_000;

const snapshotSize = (node: SceneNode): number => {
  let size = 1;
  if (node.kind === "group") {
    for (const child of node.children) {
      size += snapshotSize(child);
    }
  }
  return size;
};

const atOnce: Timing = { duration: 0, delay: 0, ease: "linear", arc: 0 };

const easings: Record<Ease, (progress: number) => number> = {
  linear: (progress) => progress,
  in: (progress) => progress ** 3,
  out: (progress) => 1 - (1 - progress) ** 3,
  inOut: (progress) =>
    progress < 0.5 ? 4 * progress ** 3 : 1 - (-2 * progress + 2) ** 3 / 2,
};

/**
 * The ease of a move that starts where another was cut. The node is moving
 * already, so the half that eases in is left out.
 */
const cutEase: Record<Ease, Ease> = {
  linear: "linear",
  in: "linear",
  out: "out",
  inOut: "out",
};

/**
 * `timing` for a move `track` starts from where it is drawn, and the seconds
 * into it to start at. A node that stands still takes it as given. One still
 * waiting out its delay keeps the time it has waited, so firings that come
 * faster than the delay do not hold it back for ever. One that is moving
 * sets out at once, without the delay or the ease in.
 */
const cutFrom = (
  track: Track,
  timing: Timing,
): { timing: Timing; elapsed: number; continued: boolean } => {
  const { leg, elapsed } = track;
  if (!leg) {
    return { timing, elapsed: 0, continued: false };
  }
  if (leg.continued || elapsed > leg.timing.delay) {
    return {
      timing: { ...timing, delay: 0, ease: cutEase[timing.ease] },
      elapsed: 0,
      continued: true,
    };
  }
  return { timing, elapsed: Math.min(elapsed, timing.delay), continued: false };
};

/** What a track shows now. */
const shownOf = (track: Track): { node: SceneNode; pose: Pose } => {
  const { leg } = track;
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
      if (track.leg) {
        return true;
      }
    }
    return false;
  }

  /** Shows `state` as it is, and ends what was under way. */
  settle(state: SceneState): void {
    this.state = state;
    this.tracks.clear();
    for (const { key, node, pose, exit } of state.keyed) {
      this.tracks.set(key, { node, pose, leg: null, elapsed: 0, exit });
    }
  }

  /**
   * Makes `state` where every node is going, from where it is drawn now.
   * `fired` names the transitions whose firing produced the state.
   */
  follow(state: SceneState, fired: readonly string[]): void {
    this.take(state, fired, true);
  }

  /**
   * Takes `state` as what time alone made of the state before, with no
   * firing. A node at rest is drawn where it is now. One on its way is
   * carried along by as much as its place changed, and arrives when it
   * would have.
   */
  drift(state: SceneState): void {
    this.take(state, [], false);
  }

  /**
   * `cut` ends the move of a node whose place changed, and starts one from
   * where it is drawn. Without a firing, only existing legs can animate.
   */
  private take(
    state: SceneState,
    fired: readonly string[],
    cut: boolean,
  ): void {
    this.state = state;
    const held = new Set(state.keyed.map(({ key }) => key));
    for (const [key, track] of this.tracks) {
      if (!held.has(key) && track.exit) {
        if (!cut) {
          this.tracks.delete(key);
          continue;
        }
        // Cut where it is drawn, and on its way out from there.
        const { node, pose } = shownOf(track);
        const passage = track.exit(fired);
        track.exit = null;
        const { timing, elapsed, continued } = cutFrom(
          track,
          passage?.timing ?? atOnce,
        );
        track.leg = {
          from: pose,
          to: passage?.pose ?? pose,
          node,
          timing,
          continued,
          leaving: true,
        };
        track.elapsed = elapsed;
      }
    }
    for (const { key, node, pose, move, enter, exit } of state.keyed) {
      const track = this.tracks.get(key);
      if (!cut && (!track || track.leg?.leaving)) {
        this.tracks.set(key, { node, pose, leg: null, elapsed: 0, exit });
        continue;
      }
      if (!track) {
        this.tracks.set(key, {
          node,
          pose: enter?.pose ?? pose,
          leg: enter
            ? {
                from: enter.pose,
                to: pose,
                node,
                timing: enter.timing,
                continued: false,
                leaving: false,
              }
            : null,
          elapsed: 0,
          exit,
        });
        continue;
      }
      track.exit = exit;
      const { leg } = track;
      // A node on its way out is going nowhere it is held.
      const going = leg?.leaving ? null : (leg?.to ?? track.pose);
      if (going && samePose(going, pose)) {
        // Only what is no number changed, such as a label's text.
        if (leg) {
          leg.node = node;
        } else {
          track.node = node;
        }
      } else if (going && !cut) {
        // Time moved its place: it is carried along, and arrives when it
        // would have.
        if (leg) {
          leg.from = shiftPose(leg.from, leg.to, pose);
          leg.to = pose;
          leg.node = node;
        } else {
          track.node = node;
          track.pose = pose;
        }
      } else {
        // Cut where it is drawn, and on its way to the new place from there.
        const from = shownOf(track).pose;
        if (samePose(from, pose)) {
          // It is there already.
          track.leg = null;
          track.elapsed = 0;
          track.node = node;
          track.pose = pose;
        } else {
          const { timing, elapsed, continued } = cutFrom(track, move);
          track.leg = {
            from,
            to: pose,
            node,
            timing,
            continued,
            leaving: false,
          };
          track.elapsed = elapsed;
        }
      }
    }
    // A leg that takes no time is covered before the next frame is drawn.
    this.advance(0);
    let exiting = 0;
    for (const track of this.tracks.values()) {
      if (!track.leg) {
        continue;
      }
      // A redirect replaces the previous subtree, even before arrival.
      track.node = track.leg.node;
      if (track.leg.leaving) {
        exiting += snapshotSize(track.node);
      }
      if (exiting > maxExitingNodes) {
        this.settle(state);
        return;
      }
    }
  }

  /** Lets `seconds` of the run pass. */
  advance(seconds: number): void {
    if (!(seconds >= 0)) {
      return;
    }
    for (const [key, track] of this.tracks) {
      const { leg } = track;
      if (!leg) {
        continue;
      }
      track.elapsed += seconds;
      if (track.elapsed < leg.timing.delay + leg.timing.duration) {
        continue;
      }
      track.leg = null;
      track.elapsed = 0;
      track.node = leg.node;
      track.pose = leg.to;
      if (leg.leaving) {
        this.tracks.delete(key);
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
