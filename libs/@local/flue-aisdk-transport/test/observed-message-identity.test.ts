/**
 * Flue's observed conversation keeps a message's object while the message is
 * unchanged, so the live projection can cache each message by reference.
 */
import { fauxAssistantMessage, fauxText } from "@earendil-works/pi-ai";
import { afterAll, expect, test } from "vitest";

import { projectLiveConversation } from "../src/client";
import { harnessAdapterConfig, startFlueHarness } from "./flue-harness";

import type { FlueConversationState } from "@flue/sdk";

const harness = await startFlueHarness();
afterAll(() => harness.stop());

const projection = { clientToolNames: harnessAdapterConfig.clientToolNames };

test("observed: an unchanged message keeps its object across observed snapshots, and so does its projection", async () => {
  const client = harness.client();
  harness.script([fauxAssistantMessage([fauxText("First answer.")])]);
  await client.wait(
    await client.send({ message: { kind: "user", body: "First question" } }),
  );

  const observation = client.observe({ live: "sse" });
  const states: FlueConversationState[] = [];
  const observed = observation.subscribe(() => {
    const { conversation } = observation.getSnapshot();
    if (conversation !== undefined && conversation !== states.at(-1)) {
      states.push(conversation);
    }
  });
  try {
    await expect.poll(() => observation.getSnapshot().phase).toBe("live");

    harness.script([
      fauxAssistantMessage([
        fauxText(
          "A second answer, long enough to stream in more than one step.",
        ),
      ]),
    ]);
    await client.wait(
      await client.send({ message: { kind: "user", body: "Second question" } }),
    );
    await expect
      .poll(() => observation.getSnapshot().conversation?.settlements.length)
      .toBe(2);
  } finally {
    observed();
    observation.close();
  }

  // The first turn's two messages, then the second turn arriving over several snapshots.
  const withSecondTurn = states.filter((state) => state.messages.length > 2);
  expect(withSecondTurn.length).toBeGreaterThan(1);
  const [firstUser, firstReply] = states[0]?.messages ?? [];
  expect(firstReply?.role).toBe("assistant");
  for (const state of states) {
    expect(state.messages[0]).toBe(firstUser);
    expect(state.messages[1]).toBe(firstReply);
  }

  const projected = states.map((state) =>
    projectLiveConversation(state, [], projection),
  );
  for (const conversation of projected) {
    expect(conversation.messages[0]).toBe(projected[0]?.messages[0]);
    expect(conversation.messages[1]).toBe(projected[0]?.messages[1]);
  }
  // The reply that changed got a new object each time it changed.
  const replies = projected.flatMap((conversation) =>
    conversation.messages[3] === undefined ? [] : [conversation.messages[3]],
  );
  expect(new Set(replies).size).toBe(
    new Set(
      withSecondTurn.flatMap((state) =>
        state.messages[3] === undefined ? [] : [state.messages[3]],
      ),
    ).size,
  );
});
