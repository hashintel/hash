/**
 * Runs one small experiment when a document opens with none, so that the
 * token playground has Simulate's result charts to judge colors on. It runs
 * the net's first scenario over its first few metrics. Prototype only.
 */

import { useEffect } from "react";

import { petrinautExperimentRequestSchema } from "@hashintel/petrinaut-core/experiments";
import {
  definePetrinautPlugin,
  type PluginHook,
} from "@hashintel/petrinaut/ui/plugin";

const SeedExperimentPlugin = definePetrinautPlugin({
  id: "website.token-playground-seed",
  name: "Token playground sample experiment",
  description:
    "Runs one small experiment on a document that has none, so the token playground has result charts to show.",
  author: "HASH",
  access: { document: "read", experiments: "write" },
});

const seededMetricCount = 4;

const useSeedExperimentPlugin: PluginHook<typeof SeedExperimentPlugin> = (
  api,
) => {
  useEffect(() => {
    // Started after a pause, so a mount that is torn down at once (as React's
    // strict mode does) starts nothing it would then cancel.
    const timer = window.setTimeout(() => {
      if (api.experiments.records.get().length > 0) {
        return;
      }
      const net = api.document.net.get();
      const [scenario] = net.scenarios ?? [];
      const metricIds = (net.metrics ?? [])
        .slice(0, seededMetricCount)
        .map((metric) => metric.id);
      if (!scenario || metricIds.length === 0) {
        return;
      }
      void api.experiments
        .run(
          petrinautExperimentRequestSchema.parse({
            name: "Sample run for the token playground",
            scenarioId: scenario.id,
            scenarioParameterValues: {},
            runCount: 30,
            seed: 1,
            dt: 0.25,
            maxTime: 52,
            metricIds,
            execution: { mode: "simulate" },
          }),
        )
        .catch(() => undefined);
    }, 800);
    return () => window.clearTimeout(timer);
  }, [api]);

  return {};
};

export const seedExperimentPlugin = SeedExperimentPlugin(
  useSeedExperimentPlugin,
);
