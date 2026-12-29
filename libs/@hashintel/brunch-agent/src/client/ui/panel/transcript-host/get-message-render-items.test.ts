import { describe, expect, test } from "vitest";

import { offerIn } from "../../../../contracts/conversation/offer-answers";
import { getMessageRenderItems } from "./get-message-render-items";

import type { PetrinautAiMessage } from "../../../hosts/petrinaut/chat-message";

describe("conversation turn structure", () => {
  test.each([
    ["a server tool part", { type: "tool-offer_answers" }],
    [
      "a dynamic tool part",
      { type: "dynamic-tool", toolName: "offer_answers" },
    ],
  ] as const)(
    "reads offered answers in %s for the composer",
    (_shape, identity) => {
      const offer = {
        questions: [
          {
            kind: "choose",
            label: "Quarantined shipment",
            text: "Quarantined shipment?",
            options: [
              { label: "Stays counted as open" },
              { label: "Drops out until released" },
            ],
          },
        ],
      };
      const offerPart = (toolCallId: string, input: unknown) =>
        ({
          ...identity,
          toolCallId,
          state: "output-available",
          input,
          output: { offered: 1 },
        }) as unknown as PetrinautAiMessage["parts"][number];
      const message: PetrinautAiMessage = {
        id: "turn",
        role: "assistant",
        parts: [
          { type: "text", text: "Does it stay counted as open?" },
          offerPart("offer-1", offer),
          offerPart("offer-malformed", { questions: [{ kind: "open" }] }),
          {
            type: "dynamic-tool",
            toolName: "ledger_commit",
            toolCallId: "commit-1",
            state: "output-available",
            input: { entries: [], endTurn: true },
            output: { status: "recorded" },
          },
        ],
      };
      const turn = getMessageRenderItems(message);
      expect(offerIn(message.parts)).toEqual(offer);
      expect(turn.answers.map((answer) => answer.part.text)).toEqual([
        "Does it stay counted as open?",
      ]);
    },
  );

  describe("several offers in one turn", () => {
    const offerPart = (toolCallId: string, questions: unknown[]) =>
      ({
        type: "tool-offer_answers",
        toolCallId,
        state: "output-available",
        input: { questions },
        output: { offered: questions.length },
      }) as unknown as PetrinautAiMessage["parts"][number];
    const quarantine = {
      kind: "choose",
      label: "Quarantined shipment",
      text: "Quarantined shipment?",
      options: [
        { label: "Stays counted as open" },
        { label: "Drops out until released" },
      ],
    };
    const demand = {
      kind: "confirm",
      label: "Production demand",
      text: "Production demand?",
    };
    const experiment = (toolCallId: string) =>
      ({
        type: "tool-createExperiment",
        toolCallId,
        state: "input-streaming",
        input: {},
      }) as unknown as PetrinautAiMessage["parts"][number];

    test("are one set of questions", () => {
      expect(
        offerIn([
          offerPart("offer-1", [quarantine]),
          experiment("experiment-1"),
          offerPart("offer-2", [demand]),
        ]),
      ).toEqual({ questions: [quarantine, demand] });
    });

    test("a question offered twice shows once, in its first place with its latest content", () => {
      const reworded = {
        ...quarantine,
        label: "quarantined shipment",
        options: [
          { label: "Counted as open" },
          { label: "Out until released" },
        ],
      };
      expect(
        offerIn([
          offerPart("offer-1", [quarantine, demand]),
          offerPart("offer-2", [reworded]),
        ]),
      ).toEqual({ questions: [reworded, demand] });
    });

    test("only a call whose input is complete and that did not fail asks anything", () => {
      const inState = (
        state: string,
        toolCallId: string,
        questions: unknown[],
      ) =>
        ({
          ...offerPart(toolCallId, questions),
          state,
          output: undefined,
          ...(state === "output-error" ? { errorText: "Failed." } : {}),
        }) as unknown as PetrinautAiMessage["parts"][number];
      expect(
        offerIn([
          inState("input-streaming", "offer-1", [quarantine]),
          inState("output-error", "offer-2", [quarantine]),
          inState("input-available", "offer-3", [demand]),
        ]),
      ).toEqual({ questions: [demand] });
    });

    test("a turn that calls no offer asks nothing", () => {
      expect(
        offerIn([{ type: "text", text: "Walk me through one order." }]),
      ).toBeUndefined();
    });
  });

  test("accepts optional mediation data without rendering unknown data", () => {
    const turn = getMessageRenderItems({
      id: "voice",
      role: "assistant",
      parts: [
        {
          type: "data-brief",
          data: {
            state: "done",
            preparationFailed: true,
            fields: { goal: "Reduce the queue", stillOpen: "Arrival rate" },
          },
        },
        {
          type: "data-voiceAgentReply",
          data: { state: "done", text: "I’ll check that." },
        },
        {
          type: "data-voiceAgentWrapUp",
          data: { state: "streaming", text: "The draft is ready." },
        },
        { type: "data-unrelated", data: { text: "Do not render" } },
      ],
    });
    expect(turn.brief?.fields).toEqual({
      goal: "Reduce the queue",
      stillOpen: "Arrival rate",
    });
    expect(turn.brief?.state).toBe("done");
    expect(turn.brief?.preparationFailed).toBe(true);
    expect(turn.voiceAgentReply?.text).toBe("I’ll check that.");
    expect(turn.voiceAgentWrapUp?.state).toBe("streaming");
    expect(turn.answers).toEqual([]);
  });
});
