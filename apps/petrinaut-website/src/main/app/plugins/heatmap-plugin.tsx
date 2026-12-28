import { useEffect, useRef } from "react";

import {
  definePetrinautPlugin,
  describeRefusal,
  type PluginExperimentsReader,
  type PluginHook,
  useStoreSelector,
} from "@hashintel/petrinaut/ui/plugin";

const HeatmapPlugin = definePetrinautPlugin({
  id: "example.heatmap",
  name: "Heatmap",
  access: { experiments: "read", windows: "write" },
  commands: {
    "show-heatmap": { label: "Show heatmap of the latest experiment" },
  },
  windowKinds: {
    heatmap: {
      title: "Heatmap",
      params: { experimentId: "experiment", metricId: "string" },
      size: { width: 520, height: 340 },
    },
  },
});

const Heatmap = ({
  experiments,
  experimentId,
  metricId,
}: {
  experiments: PluginExperimentsReader;
  experimentId: string;
  metricId: string;
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const metricFrames = useStoreSelector(
    experiments.records,
    (records) => records.find(({ id }) => id === experimentId)?.metricFrames,
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) {
      return;
    }
    context.clearRect(0, 0, canvas.width, canvas.height);

    // One column per time step, one cell per bin.
    const columns = (metricFrames ?? []).flatMap((frame) => {
      if (frame.metricId !== metricId || frame.outputType !== "distribution") {
        return [];
      }
      const { below, above } = frame.binExtent ?? { below: 0.5, above: 0.5 };
      const total = frame.bins.reduce((sum, [, count]) => sum + count, 0);
      return [
        frame.bins.map(([value, count]) => ({
          low: value - below,
          high: value + above,
          share: count / total,
        })),
      ];
    });

    let min = Infinity;
    let max = -Infinity;
    for (const { low, high } of columns.flat()) {
      min = Math.min(min, low);
      max = Math.max(max, high);
    }

    const width = canvas.width / columns.length;
    const scale = canvas.height / (max - min);
    for (const [column, cells] of columns.entries()) {
      for (const { low, high, share } of cells) {
        // The square root keeps rare values visible.
        context.fillStyle = `rgba(37, 99, 235, ${Math.sqrt(share)})`;
        context.fillRect(
          column * width,
          (max - high) * scale,
          width,
          (high - low) * scale,
        );
      }
    }
  }, [metricFrames, metricId]);

  return (
    <canvas
      ref={canvasRef}
      width={1000}
      height={560}
      style={{ display: "block", width: "100%", height: "100%" }}
    />
  );
};

const useHeatmapPlugin: PluginHook<typeof HeatmapPlugin> = ({
  experiments,
  notifications,
  windows,
}) => ({
  commands: {
    "show-heatmap": {
      run: () => {
        const latest = experiments.records.get()[0];
        const metric = latest?.metricFrames.find(
          ({ outputType }) => outputType === "distribution",
        );
        if (!latest || !metric) {
          notifications.add({ message: "No distribution to show yet." });
          return;
        }
        const opened = windows.open("heatmap", {
          experimentId: latest.id,
          metricId: metric.metricId,
        });
        if (!opened.applied) {
          notifications.add({ message: describeRefusal(opened.reason) });
        }
      },
    },
  },
  windowKinds: {
    heatmap: {
      render: (params) => <Heatmap experiments={experiments} {...params} />,
    },
  },
});

export const heatmapPlugin = HeatmapPlugin(useHeatmapPlugin);
