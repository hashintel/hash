import { describe, expect, test, vi } from "vitest";

import { toThreadMessages } from "../../../conversation-runtime/to-thread-messages";
import { definePetrinautAiInteractiveTool } from "../../ai-interactive-tool";
import { applyAutoLayoutInteractiveTool } from "./apply-auto-layout-widget";
import {
  awaitsPerson,
  getInteractiveTool,
  resolveDynamicInteractiveTool,
} from "./registry";

const hostTool = definePetrinautAiInteractiveTool({
  toolName: "confirmRelease",
  inputParser: {
    parse: (raw: unknown) => {
      if (
        typeof raw !== "object" ||
        raw === null ||
        typeof (raw as { question?: unknown }).question !== "string"
      ) {
        throw new Error("Expected a question");
      }
      return raw as { question: string };
    },
  },
  outputParser: {
    parse: (raw: unknown) => raw as { approved: boolean },
  },
  component: () => null,
});

const toolCall = (toolName: string, input: unknown) => ({
  toolName,
  toolCallId: `${toolName}-call`,
  input,
});

describe("interactive tool registry", () => {
  test("selects host calls without parsing their input during lookup", () => {
    const parse = vi.fn((input: unknown) => input);
    const conditional = definePetrinautAiInteractiveTool({
      toolName: "mutate",
      inputParser: { parse },
      outputParser: { parse: (output: unknown) => output },
      shouldHandle: ({ toolCallId }) => toolCallId === "mutate-call",
      component: () => null,
    });
    expect(
      getInteractiveTool(toolCall("mutate", { destructive: false }), [
        conditional,
      ]),
    ).toBeDefined();
    expect(
      getInteractiveTool(toolCall("mutate", { destructive: true }), [
        conditional,
      ]),
    ).toBeDefined();
    expect(parse).not.toHaveBeenCalled();
  });

  test("lets a host predicate tell apart calls with identical inputs", () => {
    const waiting = definePetrinautAiInteractiveTool({
      toolName: "mutate",
      inputParser: { parse: (input: unknown) => input },
      outputParser: { parse: (output: unknown) => output },
      shouldHandle: ({ toolCallId }) => toolCallId === "waiting",
      component: () => null,
    });
    const input = { placeId: "queue" };
    expect(
      getInteractiveTool({ toolName: "mutate", toolCallId: "waiting", input }, [
        waiting,
      ]),
    ).toBeDefined();
    expect(
      getInteractiveTool({ toolName: "mutate", toolCallId: "earlier", input }, [
        waiting,
      ]),
    ).toBeUndefined();
  });

  test("validates selected calls when resolving them, not during lookup", () => {
    const conditional = definePetrinautAiInteractiveTool({
      toolName: "confirmRelease",
      inputParser: {
        parse: (): { question: string } => {
          throw new Error("Expected a question");
        },
      },
      outputParser: { parse: (output: unknown) => output },
      shouldHandle: () => true,
      component: () => null,
    });
    expect(
      getInteractiveTool(toolCall("confirmRelease", {}), [conditional]),
    ).toBeDefined();
    expect(() =>
      resolveDynamicInteractiveTool(toolCall("confirmRelease", {}), [
        conditional,
      ]),
    ).toThrow("Expected a question");
  });

  test("resolves and validates a registered dynamic host tool", () => {
    const definition = resolveDynamicInteractiveTool(
      toolCall("confirmRelease", { question: "Ship this change?" }),
      [hostTool],
    );

    expect(definition.toolName).toBe("confirmRelease");
    expect(definition.parseInput({ question: "Ship this change?" })).toEqual({
      question: "Ship this change?",
    });
    expect(() => definition.parseInput({ question: 42 })).toThrow(
      "Expected a question",
    );
  });

  test("validates composer text mappings against the tool schemas", () => {
    const mappedTool = definePetrinautAiInteractiveTool({
      toolName: "answerQuestion",
      inputParser: {
        parse: (raw: unknown) => {
          if (
            typeof raw !== "object" ||
            raw === null ||
            typeof (raw as { question?: unknown }).question !== "string"
          ) {
            throw new Error("Expected a question");
          }
          return raw as { question: string };
        },
      },
      outputParser: {
        parse: (raw: unknown) => {
          if (
            typeof raw !== "object" ||
            raw === null ||
            typeof (raw as { answer?: unknown }).answer !== "string"
          ) {
            throw new Error("Expected an answer");
          }
          return raw as { answer: string };
        },
      },
      fromComposerText: ({ input, text }) => ({
        answer: `${input.question}: ${text}`,
      }),
      component: () => null,
    });
    const definition = resolveDynamicInteractiveTool(
      toolCall("answerQuestion", { question: "Which environment?" }),
      [mappedTool],
    );

    expect(
      definition.fromComposerText?.({
        input: { question: "Which environment?" },
        text: "Production",
      }),
    ).toEqual({ answer: "Which environment?: Production" });
    expect(() =>
      definition.fromComposerText?.({ input: {}, text: "Production" }),
    ).toThrow("Expected a question");

    const invalidOutputTool = definePetrinautAiInteractiveTool({
      toolName: "invalidAnswer",
      inputParser: { parse: () => ({ question: "Question" }) },
      outputParser: {
        parse: () => {
          throw new Error("Expected an answer");
        },
      },
      fromComposerText: () => ({ answer: "Invalid" }),
      component: () => null,
    });
    const invalidDefinition = resolveDynamicInteractiveTool(
      toolCall("invalidAnswer", {}),
      [invalidOutputTool],
    );

    expect(() =>
      invalidDefinition.fromComposerText?.({ input: {}, text: "Production" }),
    ).toThrow("Expected an answer");
  });

  test("does not map composer text when the host omits the mapper", () => {
    const definition = resolveDynamicInteractiveTool(
      toolCall("confirmRelease", { question: "Ship this change?" }),
      [hostTool],
    );

    expect(definition.fromComposerText).toBeUndefined();
  });

  test("rejects an unregistered dynamic tool by name", () => {
    expect(() =>
      resolveDynamicInteractiveTool(toolCall("missingHostTool", {}), [
        hostTool,
      ]),
    ).toThrow("Unknown AI tool: missingHostTool");
  });

  test("reports a registered host tool that declines a call as declined", () => {
    const declining = definePetrinautAiInteractiveTool({
      toolName: "confirmRelease",
      inputParser: { parse: (input: unknown) => input },
      outputParser: { parse: (output: unknown) => output },
      shouldHandle: () => false,
      component: () => null,
    });
    expect(() =>
      resolveDynamicInteractiveTool(toolCall("confirmRelease", {}), [
        declining,
      ]),
    ).toThrow(
      "AI tool confirmRelease was declined by the host for call confirmRelease-call",
    );
  });

  test("preserves the built-in applyAutoLayout branching behavior", () => {
    expect(
      getInteractiveTool(toolCall("applyAutoLayout", { askUserFirst: true }), [
        hostTool,
      ]),
    ).toBeDefined();
    expect(
      getInteractiveTool(toolCall("applyAutoLayout", { askUserFirst: false }), [
        hostTool,
      ]),
    ).toBeUndefined();
  });

  test("lets a host tool replace a built-in of the same name", () => {
    const ApprovalCard = () => null;
    const replacing = definePetrinautAiInteractiveTool({
      toolName: "applyAutoLayout",
      replacesBuiltIn: true,
      inputParser: { parse: (raw: unknown) => raw },
      outputParser: { parse: (raw: unknown) => raw },
      shouldHandle: ({ toolCallId }) => toolCallId === "waiting",
      component: ApprovalCard,
    });
    const input = { askUserFirst: true };

    const waiting = getInteractiveTool(
      { toolName: "applyAutoLayout", toolCallId: "waiting", input },
      [replacing],
    );
    expect(waiting?.Widget).toBe(ApprovalCard);
    // A call the host tool declines doesn't fall back to the built-in.
    expect(
      getInteractiveTool(
        { toolName: "applyAutoLayout", toolCallId: "earlier", input },
        [replacing],
      ),
    ).toBeUndefined();
    // A host that registers no tool of that name keeps the built-in.
    expect(
      getInteractiveTool(
        { toolName: "applyAutoLayout", toolCallId: "waiting", input },
        [hostTool],
      ),
    ).toBe(applyAutoLayoutInteractiveTool);
  });

  test("fails loudly when a host tool takes a built-in's name without saying it replaces it", () => {
    const clashing = definePetrinautAiInteractiveTool({
      toolName: "applyAutoLayout",
      inputParser: { parse: (raw: unknown) => raw },
      outputParser: { parse: (raw: unknown) => raw },
      component: () => null,
    });

    expect(() =>
      getInteractiveTool(toolCall("applyAutoLayout", { askUserFirst: true }), [
        clashing,
      ]),
    ).toThrow("conflicts with a built-in tool");
  });

  test("fails loudly when two host tools share a name", () => {
    const layout = () =>
      definePetrinautAiInteractiveTool({
        toolName: "applyAutoLayout",
        replacesBuiltIn: true,
        inputParser: { parse: (raw: unknown) => raw },
        outputParser: { parse: (raw: unknown) => raw },
        component: () => null,
      });

    expect(() =>
      getInteractiveTool(toolCall("applyAutoLayout", { askUserFirst: true }), [
        layout(),
        layout(),
      ]),
    ).toThrow("registered more than once");
  });
});

describe("a call awaiting the person", () => {
  const latestReply = (input: unknown) =>
    toThreadMessages(
      {
        messages: [
          {
            id: "a1",
            role: "assistant",
            status: { type: "complete" },
            parts: [
              {
                type: "dynamic-tool",
                toolName: "confirmRelease",
                toolCallId: "confirmRelease-call",
                state: "input-available",
                input,
              },
            ],
          },
        ],
        isRunning: false,
        stopPending: false,
        mayStop: false,
        calls: {},
        outOfDate: false,
        notice: undefined,
      },
      { awaitsPerson: (call) => awaitsPerson(call, [hostTool]) },
    )[0];

  test("waits on a work tool's call whose input its parser accepts", () => {
    expect(
      awaitsPerson(toolCall("confirmRelease", { question: "Ship?" }), [
        hostTool,
      ]),
    ).toBe(true);
    expect(latestReply({ question: "Ship?" })?.status).toEqual({
      type: "requires-action",
      reason: "tool-calls",
    });
  });

  test("doesn't wait on a call whose input its tool's parser rejects", () => {
    expect(
      awaitsPerson(toolCall("confirmRelease", { title: "Peak" }), [hostTool]),
    ).toBe(false);
    expect(latestReply({ title: "Peak" })?.status).toEqual({
      type: "complete",
      reason: "stop",
    });
  });

  test("doesn't wait on a card's call", () => {
    const card = definePetrinautAiInteractiveTool({
      toolName: "confirmRelease",
      placement: "card",
      inputParser: { parse: (raw: unknown) => raw },
      outputParser: { parse: (raw: unknown) => raw },
      component: () => null,
    });
    expect(awaitsPerson(toolCall("confirmRelease", {}), [card])).toBe(false);
  });
});
