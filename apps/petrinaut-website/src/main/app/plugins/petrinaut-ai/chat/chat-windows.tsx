/**
 * The windows the chat opens, as an example of the plugin API's `windows`. A
 * plugin that renders `AssistantChat` declares `chatWindowKinds` as its
 * `windowKinds`, and returns `chatWindows(api)` under the same key.
 */

import { Button } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import {
  describeRefusal,
  type PluginEditor,
  type PluginExperimentsReader,
  type PluginNotifications,
  type PluginWindowKindSpecs,
  type PluginWindows,
  type WindowResult,
  useStoreSelector,
} from "@hashintel/petrinaut/ui/plugin";

export const chatWindowKinds = {
  "run-summary": {
    title: "Run summary",
    params: { experimentId: "experiment" },
    size: { width: 320, height: 220 },
  },
} as const satisfies PluginWindowKindSpecs;

/** What the windows reach in the editor: the records, the location, and the editor's own windows. */
type ChatWindowsApi = {
  readonly experiments: PluginExperimentsReader;
  readonly editor: Pick<PluginEditor, "reveal">;
  readonly windows: Pick<PluginWindows, "open">;
  readonly notifications: PluginNotifications;
};

type ExperimentRecord = ReturnType<
  PluginExperimentsReader["records"]["get"]
>[number];

/** Says in a toast why a window did not open, such as one past the plugin's six. */
export const reportRefusal = (
  notifications: PluginNotifications,
  opened: WindowResult<unknown>,
) => {
  if (!opened.applied) {
    notifications.add({ message: describeRefusal(opened.reason) });
  }
};

/** The mean over the runs of one frame, or `null` for a frame without samples. */
const meanOf = (
  frame: ExperimentRecord["metricFrames"][number],
): number | null => {
  if (frame.outputType !== "distribution") {
    // `frameValue` is what the metric asks for, such as the maximum.
    const { sum, count } = frame.runAggregate;
    return count === 0 ? null : sum / count;
  }
  const { bins, binExtent = { below: 0, above: 0 } } = frame;
  const runs = bins.reduce((sum, [, count]) => sum + count, 0);
  const total = bins.reduce((sum, [value, count]) => sum + value * count, 0);
  // A bin covers values on both sides of the one it is named by, and its
  // middle stands for them.
  const middle = (binExtent.above - binExtent.below) / 2;

  return runs === 0 ? null : total / runs + middle;
};

/** A metric's mean at the last frame that has samples: the runs may end before the frames do. */
const latestMean = (
  frames: ExperimentRecord["metricFrames"],
  metricId: string,
): number | null => {
  const latest = frames.findLast(
    (frame) => frame.metricId === metricId && meanOf(frame) !== null,
  );

  return latest === undefined ? null : meanOf(latest);
};

const summaryStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "3",
  height: "[100%]",
  padding: "4",
  textStyle: "sm",
  color: "neutral.s100",
});

const metricStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  "& > span": { flex: "1", minWidth: "[0]", overflowWrap: "anywhere" },
  "& > strong": { fontVariantNumeric: "tabular-nums", color: "neutral.s120" },
});

const actionsStyle = css({ display: "flex", gap: "2", marginTop: "[auto]" });

/** How far a run is and what its metrics say, with the ways on from there. */
const RunSummary = ({
  api: { experiments, editor, windows, notifications },
  experimentId,
}: {
  api: ChatWindowsApi;
  experimentId: string;
}) => {
  const experiment = useStoreSelector(experiments.records, (records) =>
    records.find(({ id }) => id === experimentId),
  );
  // The window closes with its experiment.
  if (experiment === undefined) {
    return null;
  }

  return (
    <div className={summaryStyle}>
      <p>
        {experiment.sweep?.runsSampled ??
          experiment.progress?.completedRuns ??
          0}{" "}
        of {experiment.runCount} runs finished
      </p>
      {experiment.metricSpecs.map(({ id: metricId, label }) => (
        <div key={metricId} className={metricStyle}>
          <span>{label}</span>
          <strong>
            {latestMean(experiment.metricFrames, metricId)?.toLocaleString(
              "en",
              { maximumSignificantDigits: 3 },
            ) ?? "–"}
          </strong>
          <Button
            size="xs"
            variant="subtle"
            tone="neutral"
            aria-label={`Open the chart of ${label}`}
            onClick={() =>
              reportRefusal(
                notifications,
                windows.open("petrinaut.experiment-card", {
                  experimentId,
                  metricId,
                }),
              )
            }
          >
            Open chart
          </Button>
        </div>
      ))}
      <div className={actionsStyle}>
        <Button
          size="xs"
          variant="ghost"
          tone="neutral"
          iconName="arrowUpRight"
          iconPosition="right"
          onClick={() =>
            editor.reveal({
              kind: "simulateView",
              mode: "experiments",
              itemId: experimentId,
            })
          }
        >
          Show in Simulate
        </Button>
      </div>
    </div>
  );
};

/** What each window shows, for the plugin's contributions. */
export const chatWindows = (api: ChatWindowsApi) => ({
  "run-summary": {
    render: ({ experimentId }: { experimentId: string }) => (
      <RunSummary api={api} experimentId={experimentId} />
    ),
  },
});
