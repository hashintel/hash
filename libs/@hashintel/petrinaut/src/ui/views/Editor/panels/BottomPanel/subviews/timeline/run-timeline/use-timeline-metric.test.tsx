/** @vitest-environment jsdom */
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { use } from "react";
import { afterEach, expect, it } from "vitest";

import { DEFAULT_PETRINAUT_EXTENSIONS } from "@hashintel/petrinaut-core";
import { compileHirArtifacts } from "@hashintel/petrinaut-core/hir";

import { SDCPNContext } from "../../../../../../../../react/document/sdcpn-context";
import {
  DEFAULT_LANGUAGE_CLIENT_CONTEXT,
  LanguageClientContext,
} from "../../../../../../../../react/lsp/context";
import { useTimelineMetric } from "./use-timeline-metric";

import type { Metric, SDCPN } from "@hashintel/petrinaut-core";
import type { PropsWithChildren } from "react";

const queueLength: Metric = {
  id: "metric-queue",
  name: "QueueLength",
  code: "return state.places.Queue.count;",
};
const doubled: Metric = {
  id: "metric-doubled",
  name: "Doubled",
  code: "return metrics.QueueLength * 2;",
};
const net: SDCPN = {
  places: [
    {
      id: "queue",
      name: "Queue",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
  ],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
  metrics: [queueLength, doubled],
};

/** The document of `net`, with a language client that compiles in the test. */
const Wrapper = ({ children }: PropsWithChildren) => {
  const document = use(SDCPNContext);
  return (
    <LanguageClientContext
      value={{
        ...DEFAULT_LANGUAGE_CLIENT_CONTEXT,
        requestHirArtifacts: (sdcpn, extensions, options) =>
          Promise.resolve(compileHirArtifacts(sdcpn, extensions, options)),
      }}
    >
      <SDCPNContext
        value={{
          ...document,
          petriNetDefinition: net,
          extensions: DEFAULT_PETRINAUT_EXTENSIONS,
        }}
      >
        {children}
      </SDCPNContext>
    </LanguageClientContext>
  );
};

afterEach(cleanup);

it("compiles a plotted metric that reads another metric of the net", async () => {
  const { result } = renderHook(() => useTimelineMetric(doubled), {
    wrapper: Wrapper,
  });

  await waitFor(() => expect(result.current.key).not.toBeNull());

  expect(result.current.error).toBeNull();
  expect(result.current.evaluate).not.toBeNull();
});
