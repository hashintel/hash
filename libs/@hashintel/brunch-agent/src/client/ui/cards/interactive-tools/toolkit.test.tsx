/**
 * @vitest-environment jsdom
 */
import {
  act,
  cleanup,
  render as renderWithoutPanel,
  renderHook,
  screen,
} from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { z } from "zod";

import {
  brunchTools,
  draftPetrinautExperimentInputSchema,
  draftPetrinautExperimentOutputSchema,
} from "@hashintel/brunch-agent";

import { definePetrinautAiInteractiveTool } from "../../../tools/ai-interactive-tool";
import { approvalOptionsFor } from "../../../tools/approval-policy";
import { AiAssistantContentsUnderRuntime as AiAssistantContents } from "../../testing/contents-under-runtime";
import {
  createTestEditorApi,
  TestEditorApi,
} from "../../testing/create-test-editor-api";
import { TestAssistantPanel } from "../../testing/test-assistant-panel";
import {
  createBrunchLayoutApprovalWidget,
  createBrunchMutationApprovalInteractiveTools,
  createBrunchMutationApprovalWidget,
} from "../brunch-mutation-approval";
import { useInteractiveToolResults } from "./toolkit";

import type { PetrinautAiMessage } from "../../../hosts/petrinaut/chat-message";
import type { AddToolResultOptions } from "@assistant-ui/react";
import type { ReactNode } from "react";

// The contents fill the plugin panel's title bar; a stand-in panel draws it.
vi.mock("@hashintel/petrinaut/ui/plugin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@hashintel/petrinaut/ui/plugin")>()),
  ...(await import("../../testing/test-assistant-panel")).assistantPanelMocks,
}));

const testApi = createTestEditorApi();

const ChatFrame = ({ children }: { children: ReactNode }) => (
  <TestEditorApi api={testApi}>
    <TestAssistantPanel>{children}</TestAssistantPanel>
  </TestEditorApi>
);

const render = (ui: ReactNode) =>
  renderWithoutPanel(ui, { wrapper: ChatFrame });

const noop = () => {};

beforeAll(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      public disconnect() {}
      public observe() {}
      public unobserve() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const RemovalWidget = createBrunchMutationApprovalWidget("removeScenario");

/**
 * Brunch's approval tools, with the removal card drawn over the test's net
 * instead of the editor plugin's, and its auto layout card.
 */
const approvalTools = createBrunchMutationApprovalInteractiveTools({
  removeScenario: (props) => (
    <RemovalWidget {...props} net={testApi.document.net} />
  ),
  applyAutoLayout: createBrunchLayoutApprovalWidget(),
});

/** A card drawn by the draft tool's own input parser, which needs a whole input. */
const draftTool = definePetrinautAiInteractiveTool({
  toolName: brunchTools.draftPetrinautExperiment,
  placement: "card",
  inputParser: draftPetrinautExperimentInputSchema,
  outputParser: draftPetrinautExperimentOutputSchema,
  component: () => <p>Draft card</p>,
});

/** The gate holds each of these calls; `removeScenario` is a browser tool. */
const gateHolding = (pending: readonly string[]) => ({
  isBrowserTool: (toolName: string) => toolName === "removeScenario",
  waiting: new Set<string>(),
  deliveredHere: () => true,
  approvals: {
    pending: new Set(pending),
    optionsFor: approvalOptionsFor,
    approvalState: () => "awaiting" as const,
    refusedByPerson: () => false,
  },
});

const turnWith = (parts: PetrinautAiMessage["parts"]): PetrinautAiMessage[] => [
  {
    id: "user",
    role: "user",
    parts: [{ type: "text", text: "Remove the peak scenario" }],
  },
  { id: "assistant", role: "assistant", parts },
];

const cardOf = (toolCallId: string) =>
  document.querySelector(`[data-tool-call-id="${toolCallId}"]`);

const rowStatuses = () => document.querySelectorAll("[data-tool-status]");

describe("an interactive call whose input is still streaming", () => {
  test("draws the ordinary row while the gate already holds it, then its card once its input is available", async () => {
    const consoleError = vi.spyOn(console, "error");
    const removal = (
      part:
        | { state: "input-streaming"; input: undefined }
        | { state: "input-available"; input: { scenarioId: string } },
    ): PetrinautAiMessage["parts"] => [
      {
        type: "dynamic-tool",
        toolName: "removeScenario",
        toolCallId: "remove-scenario-call",
        ...part,
      },
    ];
    const turn = (parts: PetrinautAiMessage["parts"]) => (
      <AiAssistantContents
        onStop={noop}
        onSubmit={noop}
        status="streaming"
        interactiveTools={approvalTools}
        browserCalls={gateHolding(["remove-scenario-call"])}
        messages={turnWith(parts)}
      />
    );

    const { rerender } = render(
      turn(removal({ state: "input-streaming", input: undefined })),
    );

    expect(cardOf("remove-scenario-call")).toBeNull();
    expect(screen.queryByRole("button", { name: "Always allow" })).toBeNull();
    expect(rowStatuses()).toHaveLength(1);
    expect(consoleError).not.toHaveBeenCalled();

    await act(async () => {
      rerender(
        turn(
          removal({ state: "input-available", input: { scenarioId: "peak" } }),
        ),
      );
    });

    expect(cardOf("remove-scenario-call")).not.toBeNull();
    // The work fold opens for the decision once it draws.
    expect(
      await screen.findByRole("button", { name: "Always allow" }),
    ).toBeTruthy();
  });

  test("draws a card tool's ordinary row while another call's pending approval holds the reply", async () => {
    const consoleError = vi.spyOn(console, "error");
    render(
      <AiAssistantContents
        onStop={noop}
        onSubmit={noop}
        status="streaming"
        interactiveTools={[...approvalTools, draftTool]}
        browserCalls={gateHolding(["remove-scenario-call"])}
        messages={turnWith([
          {
            type: "dynamic-tool",
            toolName: "removeScenario",
            toolCallId: "remove-scenario-call",
            state: "input-available",
            input: { scenarioId: "peak" },
          },
          {
            type: "dynamic-tool",
            toolName: brunchTools.draftPetrinautExperiment,
            toolCallId: "draft-call",
            state: "input-streaming",
            input: { title: "Peak" },
          },
        ])}
      />,
    );

    expect(
      await screen.findByRole("button", { name: "Always allow" }),
    ).toBeTruthy();
    expect(screen.queryByText("Draft card")).toBeNull();
    expect(cardOf("draft-call")).toBeNull();
    expect(rowStatuses()).toHaveLength(1);
    expect(consoleError).not.toHaveBeenCalled();
  });
});

/** A work tool whose input needs a scenario and whose output names one. */
const pickTool = definePetrinautAiInteractiveTool({
  toolName: "pickScenario",
  inputParser: z.object({ scenarioId: z.string() }),
  outputParser: z.object({ picked: z.string() }),
  component: () => <p>Pick widget</p>,
});

describe("an interactive call whose input or output does not parse", () => {
  const turn = (part: PetrinautAiMessage["parts"][number]) => (
    <AiAssistantContents
      onStop={noop}
      onSubmit={noop}
      status="streaming"
      interactiveTools={[pickTool]}
      messages={turnWith([part])}
    />
  );

  test("draws the ordinary row for a complete input its tool's schema rejects", () => {
    const consoleError = vi.spyOn(console, "error");
    render(
      turn({
        type: "dynamic-tool",
        toolName: "pickScenario",
        toolCallId: "pick-call",
        state: "input-available",
        input: { title: "Peak" },
      }),
    );

    expect(screen.queryByText("Pick widget")).toBeNull();
    expect(cardOf("pick-call")).toBeNull();
    expect(rowStatuses()).toHaveLength(1);
    expect(consoleError).not.toHaveBeenCalled();
  });

  test("draws the ordinary row for a result its tool's schema rejects", () => {
    const consoleError = vi.spyOn(console, "error");
    render(
      turn({
        type: "dynamic-tool",
        toolName: "pickScenario",
        toolCallId: "pick-call",
        state: "output-available",
        input: { scenarioId: "peak" },
        output: { chosen: "peak" },
      }),
    );

    expect(screen.queryByText("Pick widget")).toBeNull();
    expect(cardOf("pick-call")).toBeNull();
    expect(rowStatuses()).toHaveLength(1);
    expect(consoleError).not.toHaveBeenCalled();
  });

  test("draws the widget for an input and result its tool's schema accepts", () => {
    render(
      turn({
        type: "dynamic-tool",
        toolName: "pickScenario",
        toolCallId: "pick-call",
        state: "output-available",
        input: { scenarioId: "peak" },
        output: { picked: "peak" },
      }),
    );

    expect(screen.getByText("Pick widget")).toBeTruthy();
  });
});

describe("a result submitted for a host tool that replaces a built-in", () => {
  /** Accepts only an approval, which the built-in's parser does not require. */
  const layoutTool = definePetrinautAiInteractiveTool({
    toolName: "applyAutoLayout",
    replacesBuiltIn: true,
    inputParser: { parse: (raw: unknown) => raw },
    outputParser: z.object({ approved: z.boolean() }),
    component: () => null,
  });

  const submission = (result: AddToolResultOptions["result"]) => ({
    messageId: "assistant",
    toolCallId: "layout-call",
    toolName: "applyAutoLayout",
    result,
    isError: false,
  });

  test("is validated by the host tool's parser, not the built-in's", async () => {
    const submit = vi.fn();
    const { result: addResult } = renderHook(() =>
      useInteractiveToolResults([layoutTool], submit),
    );

    await expect(
      addResult.current(submission({ applied: true })),
    ).rejects.toThrow();
    expect(submit).not.toHaveBeenCalled();

    await addResult.current(submission({ approved: true, applied: true }));
    expect(submit).toHaveBeenCalledExactlyOnceWith({
      toolCallId: "layout-call",
      toolName: "applyAutoLayout",
      output: { approved: true },
    });
  });
});
