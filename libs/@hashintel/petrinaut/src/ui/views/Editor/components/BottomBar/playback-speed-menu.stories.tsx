import { useState } from "react";

import {
  PlaybackContext,
  type PlaybackSpeed,
  type PlayMode,
} from "../../../../../react/playback/context";
import { SimulationContext } from "../../../../../react/simulation/context";
import { PlaybackSpeedMenu } from "./playback-speed-menu";

import type { Meta, StoryObj } from "@storybook/react-vite";

const meta = {
  title: "BottomBar / PlaybackSpeedMenu",
  parameters: {
    layout: "centered",
  },
} satisfies Meta;

export default meta;

type Story = StoryObj<typeof meta>;

/**
 * Interactive wrapper that provides mock context values
 * so the speed menu is fully functional in stories.
 */
const PlaybackSpeedMenuStory = ({
  simulationState = "NotRun",
  initialMaxTime = null,
  initialSpeed = 1 as PlaybackSpeed,
  initialPlayMode = "computeMax" as PlayMode,
  isViewOnlyAvailable = false,
  isComputeAvailable = true,
}: {
  simulationState?: "NotRun" | "Running" | "Complete" | "Error" | "Paused";
  initialMaxTime?: number | null;
  initialSpeed?: PlaybackSpeed;
  initialPlayMode?: PlayMode;
  isViewOnlyAvailable?: boolean;
  isComputeAvailable?: boolean;
}) => {
  const [maxTime, setMaxTime] = useState(initialMaxTime);
  const [speed, setSpeed] = useState<PlaybackSpeed>(initialSpeed);
  const [playMode, setPlayMode] = useState<PlayMode>(initialPlayMode);

  return (
    <SimulationContext
      value={{
        state: simulationState,
        error: null,
        errorItemId: null,
        parameterValues: {},
        initialMarking: {},
        selectedScenarioId: null,
        scenarioParameterValues: {},
        compiledScenarioResult: null,
        scenarioCompilationErrors: null,
        adHocScenario: null,
        adHocNetParameters: [],
        setAdHocScenario: () => {},
        dt: 0.01,
        maxTime,
        totalFrames: simulationState === "NotRun" ? 0 : 100,
        getFrame: () => Promise.resolve(null),
        getAllFrames: () => Promise.resolve([]),
        getFramesInRange: () => Promise.resolve([]),
        setSelectedScenarioId: () => {},
        setScenarioParameterValue: () => {},
        setInitialMarking: () => {},
        setParameterValue: () => {},
        setDt: () => {},
        setMaxTime,
        initialize: () => Promise.resolve(),
        run: () => {},
        pause: () => {},
        reset: () => {},
        setBackpressure: () => {},
        ack: () => {},
      }}
    >
      <PlaybackContext
        value={{
          currentFrameReader: null,
          currentViewedFrame: null,
          playbackState: "Stopped",
          currentFrameIndex: 0,
          totalFrames: 0,
          playbackSpeed: speed,
          playbackTimeScale: 1,
          playMode,
          isViewOnlyAvailable,
          isComputeAvailable,
          setCurrentViewedFrame: () => {},
          play: () => Promise.resolve(),
          pause: () => {},
          stop: () => {},
          setPlaybackSpeed: setSpeed,
          setPlaybackTimeScale: () => {},
          setPlayMode,
        }}
      >
        <PlaybackSpeedMenu />
      </PlaybackContext>
    </SimulationContext>
  );
};

export const Default: Story = {
  name: "Default (not run)",
  render: () => <PlaybackSpeedMenuStory />,
};

export const WithFixedTime: Story = {
  name: "Fixed stopping time",
  render: () => <PlaybackSpeedMenuStory initialMaxTime={10} />,
};

export const FastSpeed: Story = {
  name: "Fast playback speed",
  render: () => <PlaybackSpeedMenuStory initialSpeed={30} />,
};

export const SimulationRunning: Story = {
  name: "Simulation running",
  render: () => (
    <PlaybackSpeedMenuStory
      simulationState="Running"
      isViewOnlyAvailable
      isComputeAvailable
      initialPlayMode="computeBuffer"
    />
  ),
};

export const SimulationComplete: Story = {
  name: "Simulation complete",
  render: () => (
    <PlaybackSpeedMenuStory
      simulationState="Complete"
      isViewOnlyAvailable
      isComputeAvailable={false}
      initialPlayMode="viewOnly"
    />
  ),
};
