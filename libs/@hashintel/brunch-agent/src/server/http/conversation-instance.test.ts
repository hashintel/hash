import { createHash } from "node:crypto";

import { expect, test } from "vitest";

import { flueConversationIdWeb } from "@hashintel/brunch-agent";

import {
  conversationInstanceId,
  ownsConversationInstance,
} from "./conversation-instance";

const identities = [
  { actorKey: "brunch-owner", conversationId: "conversation-1" },
  { actorKey: "hash:web-ü", conversationId: "会話-🙂" },
  { actorKey: "", conversationId: "" },
];

test("a stored conversation keeps its instance ID, the browser's, for any code points", async () => {
  expect(conversationInstanceId(identities[0]!)).toBe(
    "569d4642dc746a69137ad2c10ee75f79c2be15df09b14a665fb497937063f1a6",
  );
  for (const identity of identities) {
    expect(conversationInstanceId(identity)).toBe(
      await flueConversationIdWeb(identity),
    );
    // The actor key's UTF-8, one NUL byte, the conversation ID's UTF-8.
    expect(conversationInstanceId(identity)).toBe(
      createHash("sha256")
        .update(
          Buffer.concat([
            Buffer.from(identity.actorKey, "utf8"),
            Buffer.from([0]),
            Buffer.from(identity.conversationId, "utf8"),
          ]),
        )
        .digest("hex"),
    );
  }
});

test("only the identity that hashed an instance ID owns it", () => {
  const identity = identities[1]!;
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
