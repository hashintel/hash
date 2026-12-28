import { describe, expect, it } from "vitest";

import { canAnswerInputRequest } from "./can-answer-input-request.js";

import type { ActorEntityUuid } from "@blockprotocol/type-system";

const alice = "00000000-0000-4000-8000-0000000000a1" as ActorEntityUuid;
const bob = "00000000-0000-4000-8000-0000000000b2" as ActorEntityUuid;

describe("canAnswerInputRequest", () => {
  it.each(["decision", "human-input"] as const)(
    "takes answers to a %s with assignees only from them",
    (type) => {
      expect(canAnswerInputRequest({ type, assignees: [alice] }, alice)).toBe(
        true,
      );
      expect(canAnswerInputRequest({ type, assignees: [alice] }, bob)).toBe(
        false,
      );
      /* Every assignee was left out, e.g. by a list of people that came out empty. */
      expect(canAnswerInputRequest({ type, assignees: [] }, alice)).toBe(false);
    },
  );

  it("takes answers to a question without assignees from anyone, and to a decision without them from no one", () => {
    expect(canAnswerInputRequest({ type: "human-input" }, bob)).toBe(true);
    expect(canAnswerInputRequest({ type: "decision" }, alice)).toBe(false);
  });
});
