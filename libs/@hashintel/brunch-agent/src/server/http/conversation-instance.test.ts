import { expect, test } from "vitest";

import { flueConversationIdWeb } from "@hashintel/brunch-agent";

import {
  conversationInstanceId,
  ownsConversationInstance,
} from "./conversation-instance";

const brunchOwner = {
  actorKey: "brunch-owner",
  conversationId: "conversation-1",
};
const hashUser = { actorKey: "hash:web-ü", conversationId: "会話-🙂" };
const empty = { actorKey: "", conversationId: "" };

/**
 * Each identity's instance ID, computed outside this package: the SHA-256 of
 * the actor key's UTF-8, one NUL byte and the conversation ID's UTF-8.
 */
const knownInstanceIds = [
  [
    brunchOwner,
    "569d4642dc746a69137ad2c10ee75f79c2be15df09b14a665fb497937063f1a6",
  ],
  [
    hashUser,
    "b02ff4b059fb172d97c0b71bb2d1ecaddf92a875ef13dcf638e105fd1fc3fff7",
  ],
  // One NUL byte alone.
  [empty, "6e340b9cffb37a989ca544e6bb780a2c78901d3fb33738768511a30617afa01d"],
] as const;

test("a stored conversation keeps its instance ID, the browser's, for any code points", async () => {
  for (const [identity, instanceId] of knownInstanceIds) {
    expect(conversationInstanceId(identity)).toBe(instanceId);
    expect(await flueConversationIdWeb(identity)).toBe(instanceId);
  }
});

test("only the identity that hashed an instance ID owns it", () => {
  const identity = hashUser;
  const instanceId = conversationInstanceId(identity);
  expect(ownsConversationInstance(identity, instanceId)).toBe(true);
  expect(
    ownsConversationInstance(
      { ...identity, actorKey: "hash:other" },
      instanceId,
    ),
  ).toBe(false);
  expect(
    ownsConversationInstance(
      { ...identity, conversationId: "another" },
      instanceId,
    ),
  ).toBe(false);
  expect(ownsConversationInstance(identity, instanceId.toUpperCase())).toBe(
    false,
  );
  expect(ownsConversationInstance(identity, instanceId.slice(1))).toBe(false);
  expect(ownsConversationInstance(identity, "")).toBe(false);
});
