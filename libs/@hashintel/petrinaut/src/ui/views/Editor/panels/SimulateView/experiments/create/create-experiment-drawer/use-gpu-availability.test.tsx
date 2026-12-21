/**
 * @vitest-environment jsdom
 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  DEFAULT_LANGUAGE_CLIENT_CONTEXT,
  LanguageClientContext,
} from "../../../../../../../../react/lsp/context";
import { sirSdcpnContextValue } from "../../experiments-story-fixtures";
import {
  GPU_ANALYSIS_DEBOUNCE_MS,
  useGpuAvailability,
} from "./use-gpu-availability";

import type { ExperimentMetricSpecInput } from "../../../../../../../../react/experiments/context";
import type { LanguageClientContextValue } from "../../../../../../../../react/lsp/context";
import type { ReactNode } from "react";

// What the analysis concludes is petrinaut-core's to test; this hook is about
// when it runs and what stands meanwhile.
const verdicts = vi.hoisted(() => ({
  gpu: null as string | null,
  adaptive: null as string | null,
}));
vi.mock("@hashintel/petrinaut-core/webgpu", () => ({
  analyzeCompilation: () => ({}),
  summarizeGpuUnavailability: () => verdicts.gpu,
  webGpuAdaptiveCompilationRefusal: () => verdicts.adaptive,
}));

const metric = (code: string): ExperimentMetricSpecInput => ({
  kind: "expression",
  id: "peak",
  label: "Peak",
  code,
  sampleRuns: "all",
  runOutput: { type: "distribution", binning: "exact" },
});

const { petriNetDefinition: sdcpn, extensions } = sirSdcpnContextValue;

describe("useGpuAvailability", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    verdicts.gpu = null;
    verdicts.adaptive = null;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("lowers the net once for a burst of spec changes, pending until it lands", async () => {
    const client = {
      ...DEFAULT_LANGUAGE_CLIENT_CONTEXT,
      requestHirArtifacts: vi.fn(
        DEFAULT_LANGUAGE_CLIENT_CONTEXT.requestHirArtifacts,
      ),
    };
    const wrapper = ({ children }: { children: ReactNode }) => (
      <LanguageClientContext value={client}>{children}</LanguageClientContext>
    );
    const { result, rerender } = renderHook(
      ({ specs }: { specs: readonly ExperimentMetricSpecInput[] }) =>
        useGpuAvailability({
          enabled: true,
          sdcpn,
          extensions,
          metricSpecs: specs,
        }),
      { initialProps: { specs: [metric("return 1;")] }, wrapper },
    );

    expect(result.current.pending).toBe(true);
    rerender({ specs: [metric("return 1 +")] });
    rerender({ specs: [metric("return 1 + 2;")] });
    expect(client.requestHirArtifacts).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(GPU_ANALYSIS_DEBOUNCE_MS);
    });

    expect(client.requestHirArtifacts).toHaveBeenCalledTimes(1);
    expect(result.current.pending).toBe(false);
  });

  it("keeps the last verdict's reasons while the next analysis is pending", async () => {
    // The metric has an artifact, so the analysis gets as far as the verdicts.
    const client: LanguageClientContextValue = {
      ...DEFAULT_LANGUAGE_CLIENT_CONTEXT,
      requestHirArtifacts: async (...request) => {
        const compiled =
          await DEFAULT_LANGUAGE_CLIENT_CONTEXT.requestHirArtifacts(...request);
        const artifact = {} as (typeof compiled.artifacts.metrics)[string];
        return {
          ...compiled,
          artifacts: { ...compiled.artifacts, metrics: { peak: artifact } },
        };
      },
    };
    const wrapper = ({ children }: { children: ReactNode }) => (
      <LanguageClientContext value={client}>{children}</LanguageClientContext>
    );
    const settle = () =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(GPU_ANALYSIS_DEBOUNCE_MS);
      });
    const { result, rerender } = renderHook(
      ({ specs }: { specs: readonly ExperimentMetricSpecInput[] }) =>
        useGpuAvailability({
          enabled: true,
          sdcpn,
          extensions,
          metricSpecs: specs,
        }),
      { initialProps: { specs: [metric("return 1;")] }, wrapper },
    );

    verdicts.adaptive = "A rate draws a random number";
    await settle();
    expect(result.current).toEqual({
      available: true,
      reason: null,
      adaptiveReason: "A rate draws a random number",
      pending: false,
    });

    // The GPU's own refusal comes first: the adaptive one is not asked for.
    verdicts.gpu = "Coloured places";
    rerender({ specs: [metric("return 2;")] });
    expect(result.current).toEqual({
      available: false,
      reason: null,
      adaptiveReason: "A rate draws a random number",
      pending: true,
    });
    await settle();
    expect(result.current).toEqual({
      available: false,
      reason: "Coloured places",
      adaptiveReason: null,
      pending: false,
    });

    rerender({ specs: [metric("return 3;")] });
    expect(result.current).toEqual({
      available: false,
      reason: "Coloured places",
      adaptiveReason: null,
      pending: true,
    });
  });
});
