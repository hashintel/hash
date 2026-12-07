/**
 * @vitest-environment jsdom
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_PETRINAUT_EXTENSIONS } from "@hashintel/petrinaut-core";

import { SDCPNContext } from "../../../../../../react/document/sdcpn-context";
import {
  DEFAULT_LANGUAGE_CLIENT_CONTEXT,
  LanguageClientContext,
} from "../../../../../../react/lsp/context";
import { MetricDrawer } from "./metric-drawer";

import type { SDCPNContextValue } from "../../../../../../react/document/sdcpn-context";
import type { LanguageClientContextValue } from "../../../../../../react/lsp/context";
import type { Metric } from "@hashintel/petrinaut-core";
import type { ReactNode } from "react";

const mutations = vi.hoisted(() => ({
  addMetric: vi.fn(),
  updateMetric: vi.fn(),
  removeMetric: vi.fn(),
  renameEntity: vi.fn(),
}));
vi.mock("../../../../../../react/editing/use-petrinaut-mutations", () => ({
  usePetrinautMutations: () => mutations,
}));

// Monaco cannot run in jsdom: the code editor becomes a plain textarea.
vi.mock("../../../../../monaco/code-editor", () => ({
  CodeEditor: ({
    onChange,
    value,
  }: {
    onChange?: (value: string | undefined) => void;
    value?: string;
  }) => (
    <textarea
      aria-label="Metric code"
      value={value ?? ""}
      onChange={(event) => onChange?.(event.target.value)}
    />
  ),
}));

vi.mock("@hashintel/ds-components", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@hashintel/ds-components")>();
  // The real Drawer portals its content where testing-library cannot reach
  // it from this tree; its parts become plain elements.
  const Drawer = Object.assign(
    ({ children }: { children: ReactNode }) => <div>{children}</div>,
    {
      Header: ({ title }: { title: string }) => <h2>{title}</h2>,
      Body: ({ children }: { children: ReactNode }) => <div>{children}</div>,
      Footer: ({ actions }: { actions: ReactNode }) => <div>{actions}</div>,
    },
  );
  return { ...actual, Drawer };
});

afterEach(cleanup);
beforeEach(() => {
  mutations.addMetric.mockReset();
  mutations.updateMetric.mockReset();
  mutations.removeMetric.mockReset();
  // A rename answers whether it went to Core.
  mutations.renameEntity.mockReset().mockReturnValue(true);
});

const queueLength: Metric = {
  id: "QueueLength",
  code: "return state.places.Queue.count;",
};

const sdcpnContextValue: SDCPNContextValue = {
  petriNetId: "test-net",
  petriNetDefinition: {
    places: [
      { id: "Queue", colorId: null, dynamicsEnabled: false, x: 0, y: 0 },
    ],
    transitions: [],
    types: [],
    parameters: [],
    differentialEquations: [],
    metrics: [
      queueLength,
      { id: "WaitTime", code: "return state.places.Queue.count * 2;" },
    ],
  },
  readonly: false,
  extensions: DEFAULT_PETRINAUT_EXTENSIONS,
  getItemType: () => null,
};

// The default client compiles nothing; here every submitted metric compiles.
const requestHirArtifacts: LanguageClientContextValue["requestHirArtifacts"] =
  async (sdcpn, ...rest) => {
    const result = await DEFAULT_LANGUAGE_CLIENT_CONTEXT.requestHirArtifacts(
      sdcpn,
      ...rest,
    );
    const metrics = Object.fromEntries(
      (sdcpn.metrics ?? []).map((metric) => [metric.id, {}]),
    ) as typeof result.artifacts.metrics;
    return { ...result, artifacts: { ...result.artifacts, metrics } };
  };

const renderDrawer = (metric?: Metric) => {
  const client = {
    ...DEFAULT_LANGUAGE_CLIENT_CONTEXT,
    requestHirArtifacts,
    initializeMetricSession:
      vi.fn<LanguageClientContextValue["initializeMetricSession"]>(),
    killMetricSession: vi.fn<LanguageClientContextValue["killMetricSession"]>(),
  };
  const onClose = vi.fn();
  const view = render(
    <LanguageClientContext value={client}>
      <SDCPNContext value={sdcpnContextValue}>
        <MetricDrawer metric={metric} onClose={onClose} />
      </SDCPNContext>
    </LanguageClientContext>,
  );
  return { client, onClose, view };
};

const button = (name: RegExp) =>
  screen.getByRole("button", { name }) as HTMLButtonElement;

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe("MetricDrawer", () => {
  it("creates a metric from an id and code, in a language session of its own", async () => {
    const { client, onClose, view } = renderDrawer();

    expect(client.initializeMetricSession).toHaveBeenCalledOnce();
    const sessionId =
      client.initializeMetricSession.mock.lastCall?.[0].sessionId;

    expect(screen.queryByRole("button", { name: /Delete$/ })).toBeNull();
    expect(button(/Cancel$/)).toBeDefined();
    expect(button(/Create$/).disabled).toBe(true);

    type("ID", "Throughput");
    type("Metric code", "return 1;");
    expect(button(/Create$/).disabled).toBe(false);

    fireEvent.click(button(/Create$/));
    await waitFor(() => expect(mutations.addMetric).toHaveBeenCalledOnce());
    expect(mutations.addMetric.mock.lastCall?.[0]).toEqual({
      id: "Throughput",
      code: "return 1;",
    });
    expect(onClose).toHaveBeenCalledOnce();

    view.unmount();
    expect(client.killMetricSession).toHaveBeenCalledExactlyOnceWith(sessionId);
  });

  it("refuses an id that is not one a metric can take, or that the net has", () => {
    renderDrawer();
    type("Metric code", "return 1;");

    type("ID", "throughput");
    expect(button(/Create$/).disabled).toBe(true);
    expect(
      screen.getByText(/^The ID of a metric is written in PascalCase/),
    ).toBeDefined();

    // A place of the net has the id `Queue`, and a metric has `QueueLength`.
    for (const taken of ["Queue", "QueueLength"]) {
      type("ID", taken);
      expect(button(/Create$/).disabled).toBe(true);
      expect(
        screen.getByText(`The ID \`${taken}\` is taken. Every ID is unique.`),
      ).toBeDefined();
    }

    type("ID", "QueueLength2");
    expect(button(/Create$/).disabled).toBe(false);
  });

  it("saves a change to a metric under its own id, and deletes it", async () => {
    const { onClose } = renderDrawer(queueLength);

    expect(screen.getByRole("heading", { name: "QueueLength" })).toBeDefined();
    expect(button(/Close$/)).toBeDefined();
    expect(button(/Save$/).disabled).toBe(true);

    type("Metric code", "return 2;");
    fireEvent.click(button(/Save$/));
    await waitFor(() =>
      expect(mutations.updateMetric).toHaveBeenCalledExactlyOnceWith({
        metricId: queueLength.id,
        update: { code: "return 2;" },
      }),
    );
    expect(mutations.renameEntity).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledOnce();

    fireEvent.click(button(/Delete$/));
    expect(mutations.removeMetric).toHaveBeenCalledExactlyOnceWith({
      metricId: queueLength.id,
    });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("renames a metric whose id changed, then saves the rest under the new id", async () => {
    const { onClose } = renderDrawer(queueLength);

    // The id of another metric is not free, and the metric's own is.
    type("ID", "WaitTime");
    expect(button(/Save$/).disabled).toBe(true);
    type("ID", "QueueLength");
    expect(button(/Save$/).disabled).toBe(true);

    type("ID", "Backlog");
    type("Metric code", "return 3;");
    fireEvent.click(button(/Save$/));
    await waitFor(() =>
      expect(mutations.updateMetric).toHaveBeenCalledExactlyOnceWith({
        metricId: "Backlog",
        update: { code: "return 3;" },
      }),
    );
    expect(mutations.renameEntity).toHaveBeenCalledExactlyOnceWith({
      kind: "metric",
      id: "QueueLength",
      to: "Backlog",
    });
    expect(mutations.renameEntity.mock.invocationCallOrder[0]).toBeLessThan(
      mutations.updateMetric.mock.invocationCallOrder[0]!,
    );
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("saves nothing when the rename is refused", async () => {
    mutations.renameEntity.mockReturnValue(false);
    const { onClose } = renderDrawer(queueLength);

    type("ID", "Backlog");
    fireEvent.click(button(/Save$/));
    await waitFor(() => expect(mutations.renameEntity).toHaveBeenCalledOnce());
    expect(mutations.updateMetric).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});
