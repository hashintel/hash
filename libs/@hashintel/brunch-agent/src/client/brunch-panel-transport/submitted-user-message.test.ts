import { describe, expect, test } from "vitest";

import {
  ledgerCommentsMessage,
  parsePetrinautUserMessageBody,
  petrinautContextualUserMessageBody,
  petrinautSubmissionContext,
  petrinautUserMessageText,
  readPetrinautSubmissionContext,
} from "@hashintel/brunch-agent";
import { petrinautDiagnosticsContextMessageId } from "@hashintel/petrinaut-core";

import { brunchSubmittedUserMessage } from "./submitted-user-message";

import type { UIMessage } from "ai";

const versionLoad = {
  id: "load-1",
  decisionTime: "2026-10-27T10:00:00.000Z",
};

const queueId = "4f0c7c9e-0000-4000-8000-00000000a001";
const otherQueueId = "4f0c7c9e-0000-4000-8000-00000000a002";
const entityId =
  "8d86c8c3-d66d-43d1-859b-676c18bcc2e5~c4b5e7a6-1a2b-4c3d-9e8f-0123456789ab";

const message = (
  id: string,
  value: string,
  role: UIMessage["role"] = "user",
): UIMessage => ({
  id,
  role,
  parts: [{ type: "text", text: value }],
});

describe("brunchSubmittedUserMessage", () => {
  test("admits an ordinary turn unchanged", () => {
    expect(brunchSubmittedUserMessage([message("user-1", "Hello.")])).toEqual({
      messageId: "user-1",
      message: { kind: "user", body: "Hello." },
    });
  });

  test("leaves Petrinaut's diagnostics context out of the human's turn", () => {
    expect(
      brunchSubmittedUserMessage([
        message("user-1", "Repair the model."),
        message(petrinautDiagnosticsContextMessageId, "One current error."),
      ]),
    ).toEqual({
      messageId: "user-1",
      message: { kind: "user", body: "Repair the model." },
    });
  });

  test("carries submission context without any diagnostics", () => {
    const context = { words: ["Petrinaut"], versionLoad };
    const expected = {
      messageId: "user-1",
      message: {
        kind: "user",
        body: petrinautContextualUserMessageBody({
          userText: "Repair the model.",
          diagnosticsContext: "",
          submissionContext: petrinautSubmissionContext(context),
        }),
      },
    };
    expect(
      brunchSubmittedUserMessage(
        [message("user-1", "Repair the model.")],
        context,
      ),
    ).toEqual(expected);
    expect(
      brunchSubmittedUserMessage(
        [
          message("user-1", "Repair the model."),
          message(petrinautDiagnosticsContextMessageId, "One current error."),
        ],
        context,
      ),
    ).toEqual(expected);
  });

  test("delivers a turn marked as Ledger comments as the comment signal, with the host's version load", () => {
    const comments = [
      { id: "n1", records: ["e1"], text: "There are two crews." },
    ];
    const signal = ledgerCommentsMessage(comments);
    const marked = (id: string) => ({
      ...message(id, signal.body),
      metadata: { ledgerComments: true },
    });
    expect(brunchSubmittedUserMessage([marked("comments-1")])).toEqual({
      messageId: "comments-1",
      message: signal,
    });
    expect(
      brunchSubmittedUserMessage([marked("comments-2")], {
        words: ["Petrinaut"],
        versionLoad,
      }),
    ).toEqual({
      messageId: "comments-2",
      message: ledgerCommentsMessage(comments, { versionLoad }),
    });
  });

  test("keeps reference directives in the person's text and frames them into this turn's context", () => {
    const queue = `:place[Queue]{name=${queueId}}`;
    const otherQueue = `:place[Queue]{name=${otherQueueId}}`;
    const entity = `:entity[Acme Ltd]{name=${entityId}}`;
    const userText = `Does ${queue} or ${otherQueue} serve ${entity}? Not :user[Lu]{name=lu}, $Queue or #Acme.`;
    const selection = [{ type: "place", id: queueId }] as const;
    const { message: admitted } = brunchSubmittedUserMessage(
      [message("user-1", userText)],
      { versionLoad, selection },
    );
    if (admitted.kind !== "user") throw new Error("Expected a user turn.");
    const body = parsePetrinautUserMessageBody(admitted.body);
    expect(body).toMatchObject({ kind: "contextual", userText });
    expect(petrinautUserMessageText(admitted.body)).toBe(userText);
    expect(readPetrinautSubmissionContext(body)).toEqual({
      words: [],
      versionLoad,
      selection,
      references: [
        { type: "place", id: queueId, label: "Queue" },
        { type: "place", id: otherQueueId, label: "Queue" },
        { type: "entity", id: entityId, label: "Acme Ltd" },
      ],
    });
  });

  test("frames only this turn's references, and none for a turn that names none", () => {
    const earlier = `Look at :place[Queue]{name=${queueId}}.`;
    const turn = [
      message("user-1", earlier),
      message("assistant-1", "It holds tokens.", "assistant"),
      message("user-2", "And the other one?"),
    ];
    expect(brunchSubmittedUserMessage(turn)).toEqual({
      messageId: "user-2",
      message: { kind: "user", body: "And the other one?" },
    });
    expect(
      brunchSubmittedUserMessage(turn, {
        references: [{ type: "place", id: queueId, label: "Queue" }],
      }),
    ).toEqual({
      messageId: "user-2",
      message: { kind: "user", body: "And the other one?" },
    });
  });

  test("a Ledger comments turn carries no references", () => {
    const comments = [
      {
        id: "n1",
        records: ["e1"],
        text: `See :place[Queue]{name=${queueId}}.`,
      },
    ];
    const signal = ledgerCommentsMessage(comments);
    expect(
      brunchSubmittedUserMessage([
        {
          ...message("comments-1", signal.body),
          metadata: { ledgerComments: true },
        },
      ]),
    ).toEqual({ messageId: "comments-1", message: signal });
  });

  test("a typed turn whose text happens to parse as comments stays the user's words", () => {
    const { body } = ledgerCommentsMessage([
      { id: "n1", records: ["e1"], text: "There are two crews." },
    ]);
    expect(brunchSubmittedUserMessage([message("user-1", body)])).toEqual({
      messageId: "user-1",
      message: { kind: "user", body },
    });
  });

  test("refuses a turn marked as Ledger comments that holds none", () => {
    expect(() =>
      brunchSubmittedUserMessage([
        {
          ...message("comments-1", "Not comments."),
          metadata: { ledgerComments: true },
        },
      ]),
    ).toThrow("The Ledger comments turn holds no comments.");
  });

  test("refuses a continuation that carries only diagnostics context", () => {
    expect(() =>
      brunchSubmittedUserMessage([
        message("user-1", "Repair the model."),
        message("assistant-1", "Changed the kernel.", "assistant"),
        message(petrinautDiagnosticsContextMessageId, "One current error."),
      ]),
    ).toThrow("The submitted user message has no text.");
  });
});
