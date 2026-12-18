import { describe, expect, test } from "vitest";

import {
  brunchSignals,
  brunchTools,
  type LedgerHistoryMessage,
  petrinautContextualUserMessageBody,
  petrinautSubmissionContext,
} from "@hashintel/brunch-agent";

import {
  commitCheckSignal,
  commitCheckSignalType,
  turnNeedsCommitCheck,
} from "./commit-check.ts";

const userMessage = (id: string, text: string): LedgerHistoryMessage => ({
  id,
  role: "user",
  purpose: "user",
  parts: [{ type: "text", text }],
});

const reply = (id: string, ...parts: unknown[]): LedgerHistoryMessage => ({
  id,
  role: "assistant",
  purpose: "assistant",
  parts: [{ type: "text", text: "Thanks, that closes it." }, ...parts],
});

const commitPart = (status: "recorded" | "refused") => ({
  type: "dynamic-tool",
  toolName: brunchTools.ledgerCommit,
  toolCallId: `commit-${status}`,
  state: "output-available",
  input: { entries: [], endTurn: true },
  output: { status },
});

const checkSignal: LedgerHistoryMessage = {
  id: "check",
  role: "system",
  purpose: "dispatch",
  signal: { tagName: commitCheckSignalType },
  parts: [{ type: "text", text: commitCheckSignal.body }],
};

const earlierTurn = [
  userMessage("u0", "We quarantine Flowbind on arrival."),
  reply("a0", commitPart("recorded")),
];

type CheckedHistory = Parameters<typeof turnNeedsCommitCheck>[0];

const history = (
  ...messages: CheckedHistory["messages"][number][]
): CheckedHistory => ({
  messages: [...earlierTurn, ...messages],
});

describe("turnNeedsCommitCheck", () => {
  test("fires when the person's turn recorded nothing", () => {
    expect(
      turnNeedsCommitCheck(
        history(userMessage("u1", "Quality releases it in four days.")),
      ),
    ).toBe(true);
    expect(
      turnNeedsCommitCheck(
        history(
          userMessage("u1", "Quality releases it in four days."),
          reply("a1"),
        ),
      ),
    ).toBe(true);
  });

  test("does not fire once a commit was recorded in the turn", () => {
    expect(
      turnNeedsCommitCheck(
        history(
          userMessage("u1", "Quality releases it in four days."),
          reply("a1", commitPart("recorded")),
        ),
      ),
    ).toBe(false);
  });

  test("fires when the turn's only commit was refused", () => {
    expect(
      turnNeedsCommitCheck(
        history(
          userMessage("u1", "Quality releases it in four days."),
          reply("a1", commitPart("refused")),
        ),
      ),
    ).toBe(true);
  });

  test("fires at most once a turn", () => {
    expect(
      turnNeedsCommitCheck(
        history(
          userMessage("u1", "Quality releases it in four days."),
          reply("a1"),
          checkSignal,
        ),
      ),
    ).toBe(false);
  });

  test("reads the person's words inside the host's envelope", () => {
    const enveloped = (userText: string) =>
      petrinautContextualUserMessageBody({
        userText,
        diagnosticsContext: "",
        submissionContext: petrinautSubmissionContext({
          interviewBudget: {
            level: "standard",
            questionCap: 6,
            asked: 6,
            remaining: 0,
          },
        }),
      });
    expect(
      turnNeedsCommitCheck(
        history(userMessage("u1", enveloped("Two signatures.")), reply("a1")),
      ),
    ).toBe(true);
    expect(
      turnNeedsCommitCheck(
        history(userMessage("u1", enveloped("  ")), reply("a1")),
      ),
    ).toBe(false);
  });

  test("skips a turn no person wrote", () => {
    const comments: LedgerHistoryMessage = {
      id: "comments",
      role: "system",
      purpose: "dispatch",
      signal: { tagName: brunchSignals.ledgerComments },
      parts: [
        {
          type: "text",
          text: JSON.stringify({
            comments: [{ id: "n1", records: ["e1"], text: "Not Tuesdays." }],
          }),
        },
      ],
    };
    expect(turnNeedsCommitCheck(history(comments, reply("a1")))).toBe(false);
    expect(turnNeedsCommitCheck({ messages: [reply("a1")] })).toBe(false);
  });

  describe("with a message that joined the running response", () => {
    // History holds the response as one assistant message, the joined
    // message after it, and only messages recorded during a turn carry a
    // `turnId`.
    const respond = (...parts: unknown[]) => ({
      ...reply("a1", ...parts),
      turnId: "turn-1",
    });
    const joined = {
      ...userMessage("u2", "Quarantine lasts a week."),
      turnId: "turn-2",
    };
    const opening = userMessage("u1", "Quality releases it in four days.");
    // When a response's instructions differ from the last ones, the runtime
    // records this notice: outside a turn after the delivery that starts the
    // response, within a turn after a joined message.
    const instructionsNotice: LedgerHistoryMessage = {
      id: "instructions",
      role: "system",
      purpose: "advisory",
      parts: [{ type: "text", text: "System instructions updated." }],
    };
    const otherSignal: LedgerHistoryMessage = {
      id: "other-signal",
      role: "system",
      purpose: "dispatch",
      signal: { tagName: "brunch.other" },
      parts: [{ type: "text", text: "Another signal." }],
    };

    test("does not fire when the response recorded a commit after the joined message", () => {
      expect(
        turnNeedsCommitCheck(
          history(
            opening,
            respond(commitPart("recorded"), commitPart("recorded")),
            joined,
          ),
        ),
      ).toBe(false);
    });

    test("does not fire when the response's only commit came before the joined message", () => {
      expect(
        turnNeedsCommitCheck(
          history(opening, respond(commitPart("recorded")), joined),
        ),
      ).toBe(false);
    });

    test("fires when the response recorded nothing", () => {
      expect(turnNeedsCommitCheck(history(opening, respond(), joined))).toBe(
        true,
      );
    });

    test("does not count a commit from an earlier response", () => {
      expect(
        turnNeedsCommitCheck(
          history(
            opening,
            respond(commitPart("recorded")),
            userMessage("u2", "Quarantine lasts a week."),
          ),
        ),
      ).toBe(true);
      expect(
        turnNeedsCommitCheck(
          history(
            opening,
            respond(commitPart("recorded")),
            userMessage("u2", "Quarantine lasts a week."),
            { ...reply("a2"), turnId: "turn-3" },
          ),
        ),
      ).toBe(true);
    });

    test("does not count this check's signal from an earlier response", () => {
      expect(
        turnNeedsCommitCheck(
          history(
            opening,
            respond(),
            checkSignal,
            userMessage("u2", "Quarantine lasts a week."),
            { ...reply("a2"), turnId: "turn-3" },
          ),
        ),
      ).toBe(true);
    });

    describe("after this check's signal", () => {
      // The signal is recorded outside a turn, and a message that joins the
      // continuation it started comes after it. The response's one assistant
      // message holds the commits of every step, the continuation's and the
      // joined message's answer alike.
      test.each([
        ["a step after the signal recorded a commit", [commitPart("recorded")]],
        ["nothing was recorded", []],
        ["the only commit was refused", [commitPart("refused")]],
      ])("does not fire again when %s", (_case, parts) => {
        expect(
          turnNeedsCommitCheck(
            history(opening, respond(...parts), checkSignal, joined, {
              ...instructionsNotice,
              turnId: "turn-2",
            }),
          ),
        ).toBe(false);
      });

      test("does not fire again when another signal follows it outside a turn", () => {
        expect(
          turnNeedsCommitCheck(
            history(opening, respond(), checkSignal, otherSignal, joined),
          ),
        ).toBe(false);
      });
    });

    describe("with signals and notices recorded outside a turn", () => {
      test.each([
        ["an instructions notice", instructionsNotice],
        ["another signal", otherSignal],
      ])(
        "judges the response from its delivery when %s follows it",
        (_case, notice) => {
          expect(
            turnNeedsCommitCheck(history(opening, notice, respond(), joined)),
          ).toBe(true);
          expect(
            turnNeedsCommitCheck(
              history(opening, notice, respond(commitPart("recorded")), joined),
            ),
          ).toBe(false);
        },
      );

      test("judges the response from its delivery when a signal of a turn follows the joined message", () => {
        const joinedSignal = { ...otherSignal, turnId: "turn-2" };
        expect(
          turnNeedsCommitCheck(
            history(opening, otherSignal, respond(), joined, joinedSignal),
          ),
        ).toBe(true);
        expect(
          turnNeedsCommitCheck(
            history(
              opening,
              otherSignal,
              respond(),
              checkSignal,
              joined,
              joinedSignal,
            ),
          ),
        ).toBe(false);
      });
    });
  });
});

test("the signal asks for a commit without forcing one", () => {
  expect(commitCheckSignal).toMatchObject({
    kind: "signal",
    type: commitCheckSignalType,
    tagName: commitCheckSignalType,
  });
  expect(commitCheckSignal.body).toContain(brunchTools.ledgerCommit);
});
