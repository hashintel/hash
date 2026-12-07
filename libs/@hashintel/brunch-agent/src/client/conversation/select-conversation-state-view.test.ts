import { expect, test } from "vitest";

import { initialConversationState } from "./reduce-conversation";
import { selectConversationStateView } from "./select-conversation-state-view";

import type {
  ConversationRecordMessage,
  ConversationRecordSettlement,
} from "./conversation-record";
import type { ConversationState } from "./reduce-conversation";

const message = (
  role: "user" | "assistant",
  submissionId: string,
): ConversationRecordMessage => ({
  id: `${role}-${submissionId}`,
  role,
  purpose: role,
  display: "visible",
  submissionId,
  parts: [{ type: "text", text: "Hello.", state: "done" }],
});

/** Another page's submission, running until `settlements` settles it. */
const withRecord = (
  settlements: readonly ConversationRecordSettlement[],
): ConversationState => ({
  ...initialConversationState,
  observation: {
    phase: "live",
    record: {
      conversationId: "conversation-1",
      messages: [
        message("user", "submission-9"),
        message("assistant", "submission-9"),
      ],
      settlements,
    },
    error: undefined,
  },
});

test("Stop is offered while a submission another page started runs", () => {
  expect(selectConversationStateView(withRecord([]))).toMatchObject({
    isRunning: true,
    mayStop: true,
    stopPending: false,
  });
});

test("Stop is offered while this page's send is being admitted", () => {
  const view = selectConversationStateView({
    ...initialConversationState,
    sends: [
      {
        messageId: "page-1",
        text: "Hello.",
        context: undefined,
        state: "sending",
      },
    ],
  });
  expect(view).toMatchObject({ mayStop: true, stopPending: false });
});

test("Stop is not offered while one waits for the record, which shows it pending", () => {
  const view = selectConversationStateView({
    ...withRecord([]),
    stop: { submissionId: "submission-9", reason: "user", state: "requested" },
  });
  expect(view).toMatchObject({ mayStop: false, stopPending: true });
  expect(view.messages.at(-1)).toMatchObject({ status: { type: "running" } });
});

test("a failed Stop is not pending, and Stop is offered again", () => {
  const view = selectConversationStateView({
    ...withRecord([]),
    stop: { submissionId: "submission-9", reason: "user", state: "failed" },
  });
  expect(view).toMatchObject({ mayStop: true, stopPending: false });
});

test("the stopped ending comes from the settlement alone", () => {
  const view = selectConversationStateView(
    withRecord([{ submissionId: "submission-9", outcome: "aborted" }]),
  );
  expect(view).toMatchObject({
    isRunning: false,
    mayStop: false,
    stopPending: false,
  });
  expect(view.messages.at(-1)).toMatchObject({
    status: { type: "incomplete", reason: "cancelled" },
  });
});

test("nothing running offers no Stop", () => {
  expect(selectConversationStateView(initialConversationState)).toMatchObject({
    mayStop: false,
    stopPending: false,
  });
});
