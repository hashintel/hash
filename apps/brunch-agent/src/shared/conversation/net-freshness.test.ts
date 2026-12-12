import { OPENAI_MODELS } from "@earendil-works/pi-ai/providers/openai.models";
import { expect, test } from "vitest";

import { createBrunchContextProjection } from "../context-projection";
import {
  createNetViewTracker,
  expectedNetRevision,
  noNetViewRefusal,
} from "./net-freshness";

import type { NetCarrier, NetShown } from "../context-projection";
import type { ContextProjectionEntry } from "@flue/runtime";

type Revision = { before?: string; after?: string };

const resultEntry = (
  toolCallId: string,
  toolName: string,
  documentRevision: Revision,
  readBack?: object,
): ContextProjectionEntry => ({
  id: `entry-${toolCallId}`,
  message: {
    role: "toolResult",
    toolCallId,
    toolName,
    isError: false,
    content: [
      {
        type: "text",
        text: JSON.stringify({
          brunchBrowserResult: true,
          output: { id: toolCallId },
          metadata: {
            documentRevision,
            ...(readBack === undefined ? {} : { readBack }),
          },
        }),
      },
    ],
  },
});

const read = (toolCallId: string, before: string) =>
  resultEntry(toolCallId, "getLatestNetDefinition", { before });
const change = (toolCallId: string, before: string, after: string) =>
  resultEntry(
    toolCallId,
    "addPlace",
    { before, after },
    { places: [toolCallId] },
  );

/** What the projection records for these entries, with the given carrier. */
const shownBy = (
  entries: readonly ContextProjectionEntry[],
  netCarrier: NetCarrier = "trailingBlock",
): NetShown => {
  let recorded: NetShown | undefined;
  createBrunchContextProjection({
    chatModel: () =>
      netCarrier === "trailingBlock"
        ? OPENAI_MODELS["gpt-6.1-sol"]
        : OPENAI_MODELS["gpt-4o"],
    observe: (_entries, net) => {
      recorded = net;
    },
  })(entries);
  if (!recorded) throw new Error("The projection recorded nothing.");
  return recorded;
};

test("the tracker holds the latest view each conversation was shown, apart per agent", () => {
  const tracker = createNetViewTracker();
  const petrinaut = { agentName: "petrinaut", instanceId: "conversation" };
  const hash = { agentName: "hash", instanceId: "conversation" };
  const first = shownBy([read("read", "r1")]);
  tracker.observe(petrinaut, first);
  expect(tracker.view(petrinaut)).toBe(first);
  expect(tracker.view(hash)).toBeUndefined();
  const second = shownBy([read("read", "r1"), change("place", "r1", "r2")]);
  tracker.observe(petrinaut, second);
  expect(tracker.view(petrinaut)).toBe(second);
});

test("a forgotten conversation has no record, another keeps its own, and an agent with none left holds nothing", () => {
  const tracker = createNetViewTracker();
  const first = { agentName: "petrinaut", instanceId: "first" };
  const second = { agentName: "petrinaut", instanceId: "second" };
  const view = shownBy([read("read", "r1")]);
  tracker.observe(first, view);
  tracker.observe(second, view);
  tracker.forget(first);
  expect(tracker.view(first)).toBeUndefined();
  expect(tracker.view(second)).toBe(view);
  expect(tracker.holds("petrinaut")).toBe(true);
  tracker.forget(second);
  expect(tracker.holds("petrinaut")).toBe(false);
  // With no view, a change is refused rather than throwing.
  expect(expectedNetRevision(tracker.view(first))).toEqual({
    refusal: noNetViewRefusal,
  });
});

test("a change is expected at the revision of the view the model was shown", () => {
  for (const carrier of ["trailingBlock", "toolResult"] as const) {
    expect(
      expectedNetRevision(
        shownBy([read("read", "r1"), change("place", "r1", "r2")], carrier),
      ),
    ).toEqual({ revision: "r2" });
    expect(
      expectedNetRevision(
        shownBy([change("place", "r1", "r2"), read("read", "r3")], carrier),
      ),
    ).toEqual({ revision: "r3" });
  }
});

test("a change that left the document unchanged does not count as a view of the net", () => {
  const unchanged = resultEntry("no-op", "updatePlace", { before: "r1" });
  expect(expectedNetRevision(shownBy([unchanged]))).toEqual({
    refusal: noNetViewRefusal,
  });
  expect(expectedNetRevision(shownBy([read("read", "r1"), unchanged]))).toEqual(
    { revision: "r1" },
  );
});

test("a read that reported no revision falls back to the latest earlier net result's", () => {
  const unrevised = resultEntry("unrevised", "getLatestNetDefinition", {});
  for (const carrier of ["trailingBlock", "toolResult"] as const) {
    expect(
      expectedNetRevision(
        shownBy([change("place", "r1", "r2"), unrevised], carrier),
      ),
    ).toEqual({ revision: "r2" });
    expect(
      expectedNetRevision(shownBy([read("read", "r1"), unrevised], carrier)),
    ).toEqual({ revision: "r1" });
    expect(expectedNetRevision(shownBy([unrevised], carrier))).toEqual({
      refusal: noNetViewRefusal,
    });
  }
  // The read is still the view: no read-back is shown after it.
  expect(shownBy([change("place", "r1", "r2"), unrevised]).block).toBe(
    undefined,
  );
});

test("a change without its read-back does not count as a view of the net", () => {
  // A website build that predates the read-back still reports the revision.
  const bare = resultEntry("place", "addPlace", { before: "r1", after: "r2" });
  expect(expectedNetRevision(shownBy([bare]))).toEqual({
    refusal: noNetViewRefusal,
  });
});

test("a change with no view of the net in context is refused before it is issued", () => {
  expect(expectedNetRevision(shownBy([]))).toEqual({
    refusal: noNetViewRefusal,
  });
  expect(expectedNetRevision(undefined)).toEqual({
    refusal: noNetViewRefusal,
  });
});
