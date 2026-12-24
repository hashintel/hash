import { animateValue, cancelFrame, frame, type MotionValue } from "motion";
import { useLayoutEffect, useState } from "react";

import {
  listsDefinitions,
  useEditorFields,
  useEditorState,
} from "./editor-context";
import {
  assistantWantsRoom,
  createPanelPresence,
  type PanelPlacement,
} from "./panel-presence";
import { PanelPresenceContext } from "./panel-presence-context";
import { usePanelSizes } from "./panel-sizes-context";
import { propertiesSelectionOf } from "./use-selection";
import { useUserSettings } from "./user-settings-context";

/** How a panel slides in and out. The duration is in milliseconds. */
const panelTransition = { duration: 150, ease: [0.16, 1, 0.3, 1] } as const;
/** How the AI assistant arrives, leaves, docks and floats. */
const assistantTransition = { duration: 150, ease: "easeInOut" } as const;

const prefersReducedMotion = () =>
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Takes a Motion value to `target` whenever the target changes: animated, or
 * in one step where the user wants no animation. A change of target while an
 * animation runs starts the next one from where the value is.
 */
const useAnimatedTo = (
  value: MotionValue<number>,
  target: number,
  transition: typeof panelTransition | typeof assistantTransition,
  animated: boolean,
) => {
  // A layout effect, so the first frame of the animation is the frame in
  // which React shows the panel's new state.
  useLayoutEffect(() => {
    if (value.get() === target) {
      return;
    }
    if (!animated || prefersReducedMotion()) {
      value.jump(target);
      return;
    }
    // An animation of a number that sets the value, which is all a slide
    // needs: Motion's `animate` also animates elements, and adds five times
    // the code of everything else this editor takes from Motion.
    const animation = animateValue({
      keyframes: [value.get(), target],
      duration: transition.duration,
      ease: transition.ease,
      onUpdate: (latest) => value.set(latest),
    });
    // Motion counts an animation's time from this call. The render that
    // opens a panel can take as long as several frames, and the first frame
    // drawn would then show most of the slide already done. Counting from
    // that first frame shows the slide from its start, as a CSS transition
    // does.
    const startOnFirstFrame = () => {
      animation.time = 0;
    };
    frame.read(startOnFirstFrame);
    return () => {
      cancelFrame(startOnFirstFrame);
      animation.stop();
    };
  }, [value, target, transition, animated]);
};

/**
 * Owns the panels' presence: starts the values where the editor's state puts
 * the panels, and has Motion animate them whenever that state changes. The
 * left sidebar's width changes with its mode the same way.
 */
export const PanelPresenceProvider: React.FC<React.PropsWithChildren> = ({
  children,
}) => {
  const {
    isLeftSidebarOpen,
    isSearchOpen,
    isBottomPanelOpen,
    isAiAssistantOpen,
    assistantPlacement,
  } = useEditorFields(
    "isLeftSidebarOpen",
    "isSearchOpen",
    "isBottomPanelOpen",
    "isAiAssistantOpen",
    "assistantPlacement",
  );
  const showsProperties = useEditorState(
    (editor) => propertiesSelectionOf(editor).size > 0,
  );
  const sidebarListsDefinitions = useEditorState(listsDefinitions);
  const showAnimations = useUserSettings((settings) => settings.showAnimations);
  // The left sidebar keeps a width for each of its modes.
  const leftSidebarWidth = useUserSettings((settings) =>
    sidebarListsDefinitions
      ? settings.definitionsSidebarWidth
      : settings.leftSidebarWidth,
  );
  const panelSizes = usePanelSizes();

  const placement: PanelPlacement = {
    open: {
      // Search opens the sidebar without its toggle.
      leftSidebar: isLeftSidebarOpen || isSearchOpen,
      // A selection the Properties panel has something to show for opens it.
      propertiesPanel: showsProperties,
      bottomPanel: isBottomPanelOpen,
      aiAssistant: isAiAssistantOpen,
    },
    isAssistantDocked: assistantPlacement === "docked",
  };
  const [presence] = useState(() => createPanelPresence(placement));
  const { shown, aiAssistantDocked, aiAssistantHasRoom } = presence;

  useAnimatedTo(
    shown.leftSidebar,
    placement.open.leftSidebar ? 1 : 0,
    panelTransition,
    showAnimations,
  );
  // A drag of the sidebar's edge saves the width it ends at, which is then
  // the width the sidebar has: this moves it only when its mode changes.
  useAnimatedTo(
    panelSizes.leftSidebarWidth,
    leftSidebarWidth,
    panelTransition,
    showAnimations,
  );
  useAnimatedTo(
    shown.propertiesPanel,
    placement.open.propertiesPanel ? 1 : 0,
    panelTransition,
    showAnimations,
  );
  useAnimatedTo(
    shown.bottomPanel,
    placement.open.bottomPanel ? 1 : 0,
    panelTransition,
    showAnimations,
  );
  useAnimatedTo(
    shown.aiAssistant,
    placement.open.aiAssistant ? 1 : 0,
    assistantTransition,
    showAnimations,
  );
  useAnimatedTo(
    aiAssistantDocked,
    placement.isAssistantDocked ? 1 : 0,
    assistantTransition,
    showAnimations,
  );

  // After the animations above, which this effect relies on having started.
  const wantsRoom = assistantWantsRoom(placement);
  useLayoutEffect(() => {
    if (!wantsRoom) {
      aiAssistantHasRoom.set(0);
      return;
    }
    const takeRoomOnceArrived = () => {
      if (shown.aiAssistant.get() === 1 && aiAssistantDocked.get() === 1) {
        aiAssistantHasRoom.set(1);
      }
    };
    takeRoomOnceArrived();
    const stopWatchingShown = shown.aiAssistant.on(
      "change",
      takeRoomOnceArrived,
    );
    const stopWatchingDocked = aiAssistantDocked.on(
      "change",
      takeRoomOnceArrived,
    );
    return () => {
      stopWatchingShown();
      stopWatchingDocked();
    };
  }, [wantsRoom, shown.aiAssistant, aiAssistantDocked, aiAssistantHasRoom]);

  return (
    <PanelPresenceContext value={presence}>{children}</PanelPresenceContext>
  );
};
