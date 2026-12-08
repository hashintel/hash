import { expect, test } from "vitest";

import { flueConversationIdWeb } from "@hashintel/brunch-agent";

import { flueConversationId, ownsFlueInstance } from "./conversation-instance";

const identity = {
  actorKey: "hash:web-alice",
  conversationId: "conversation-1",
};

test("the server's instance ID is the browser's", async () => {
  expect(flueConversationId(identity)).toBe(
    await flueConversationIdWeb(identity),
  );
});

test("only the actor and conversation that hashed an instance ID own it", () => {
  const instanceId = flueConversationId(identity);
  expect(ownsFlueInstance(identity, instanceId)).toBe(true);
  expect(
    ownsFlueInstance({ ...identity, actorKey: "hash:web-bob" }, instanceId),
  ).toBe(false);
  expect(
    ownsFlueInstance(
      { ...identity, conversationId: "conversation-2" },
      instanceId,
    ),
  ).toBe(false);
  expect(ownsFlueInstance(identity, "not-a-hash")).toBe(false);
  expect(ownsFlueInstance(identity, instanceId.slice(1))).toBe(false);
});
