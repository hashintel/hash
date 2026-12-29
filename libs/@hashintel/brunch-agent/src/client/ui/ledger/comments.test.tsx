/** @vitest-environment jsdom */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { parseLedgerComments } from "@hashintel/brunch-agent";
import {
  createJsonDocHandle,
  createPetrinaut,
} from "@hashintel/petrinaut-core";

import { pendingCommentsFor } from "./comments";
import { LedgerCommentsBar } from "./comments-bar";

import type { HostSend } from "../../flue/open-session";

afterEach(cleanup);

const onCrew = { records: ["e1"], text: "There are two crews." };

test("independent editors issue distinct comment identities without consulting shared history", () => {
  const first = pendingCommentsFor({}, "conversation");
  const second = pendingCommentsFor({}, "conversation");
  const firstId = first.add(onCrew).id;
  const secondId = second.add(onCrew).id;
  expect(firstId).not.toBe(secondId);
  first.discard();
  expect(first.add(onCrew).id).not.toBe(firstId);
});

test("pending comments belong to a conversation, not just its editor", () => {
  const net = {};
  const previous = pendingCommentsFor(net, "before-clear");
  previous.add(onCrew);
  const current = pendingCommentsFor(net, "after-clear");
  expect(current.get().comments).toEqual([]);
  expect(pendingCommentsFor(net, "before-clear")).toBe(previous);
  expect(previous.get().comments).toHaveLength(1);
});

test("an uncertain batch belongs to its owner: another owner of the editor neither sees nor sends it, and its owner resends under the same messageId", async () => {
  const net = {};
  const owner = JSON.stringify(["actor-a", false, "/a", "conversation"]);
  const mine = pendingCommentsFor(net, owner);
  mine.add(onCrew);
  const first = vi.fn<HostSend>().mockResolvedValue("unconfirmed");
  mine.send(first);
  await vi.waitFor(() => expect(mine.get().sending).toBe("uncertain"));

  for (const other of [
    JSON.stringify(["actor-b", false, "/a", "conversation"]),
    JSON.stringify(["actor-a", true, "/a", "conversation"]),
    JSON.stringify(["actor-a", false, "/b", "conversation"]),
    JSON.stringify(["actor-a", false, "/a", "another"]),
  ]) {
    const theirs = pendingCommentsFor(net, other);
    expect(theirs.get()).toEqual({ comments: [], sending: "idle" });
    const send = vi.fn<HostSend>().mockResolvedValue("admitted");
    theirs.send(send);
    expect(send).not.toHaveBeenCalled();
  }
  // Another editor of the same net counts by its object.
  expect(pendingCommentsFor({}, owner).get().comments).toEqual([]);

  const resumed = vi.fn<HostSend>().mockResolvedValue("admitted");
  pendingCommentsFor(net, owner).send(resumed);
  expect(resumed).toHaveBeenCalledOnce();
  expect(resumed.mock.calls[0]?.[0]).toMatchObject({
    messageId: first.mock.calls[0]?.[0].messageId,
    text: first.mock.calls[0]?.[0].text,
    ledgerComments: true,
  });
  await vi.waitFor(() => expect(mine.get().comments).toEqual([]));
});

test("sends every pending comment as one turn, keeping comments added meanwhile", async () => {
  const comments = pendingCommentsFor({}, "conversation");
  const first = comments.add(onCrew);
  let settle = () => {};
  const submitText = vi.fn<HostSend>(
    () =>
      new Promise((resolve) => {
        settle = () => resolve("admitted");
      }),
  );
  comments.send(submitText);
  comments.send(submitText);
  const later = comments.add({ records: ["c1"], text: "Only in winter." });

  expect(submitText).toHaveBeenCalledOnce();
  const request = submitText.mock.calls[0]?.[0];
  expect(request).toMatchObject({ ledgerComments: true });
  expect(parseLedgerComments(request?.text ?? "")).toEqual([first]);
  expect(comments.get().sending).toBe("pending");

  settle();
  await vi.waitFor(() => expect(comments.get().sending).toBe("idle"));
  expect(comments.get().comments).toEqual([later]);
});

test("keeps a rejected batch editable and sends its current text on retry", async () => {
  const comments = pendingCommentsFor({}, "conversation");
  const comment = comments.add(onCrew);
  comments.send(async () => "not-admitted");
  await vi.waitFor(() => expect(comments.get().sending).toBe("failed"));
  expect(comments.get().comments).toHaveLength(1);
  comments.edit(comment.id, "  There are three crews.  ");
  const submitText = vi.fn<HostSend>().mockResolvedValue("admitted");
  comments.send(submitText);
  expect(
    parseLedgerComments(submitText.mock.calls[0]?.[0].text ?? "")?.[0]?.text,
  ).toBe("There are three crews.");
  await vi.waitFor(() => expect(comments.get().comments).toEqual([]));
});

test.each([
  ["not-admitted", "failed"],
  ["unconfirmed", "uncertain"],
] as const)("a batch whose send answers %s is %s", async (outcome, sending) => {
  const comments = pendingCommentsFor({}, "conversation");
  comments.add(onCrew);
  comments.send(async () => outcome);
  await vi.waitFor(() => expect(comments.get().sending).toBe(sending));
  expect(comments.get().comments).toHaveLength(1);
});

test("retries an uncertain admission with the same immutable batch and delivery identity", async () => {
  const comments = pendingCommentsFor({}, "conversation");
  const first = comments.add(onCrew);
  const submitText = vi
    .fn<HostSend>()
    .mockResolvedValueOnce("unconfirmed")
    .mockResolvedValueOnce("admitted");
  comments.send(submitText);
  await vi.waitFor(() => expect(comments.get().sending).toBe("uncertain"));
  const later = comments.add({ records: ["c1"], text: "Another correction." });
  comments.send(submitText);
  expect(submitText.mock.calls[0]?.[0].messageId).toEqual(expect.any(String));
  expect(submitText.mock.calls[1]?.[0]).toEqual(submitText.mock.calls[0]?.[0]);
  expect(parseLedgerComments(submitText.mock.calls[1]?.[0].text ?? "")).toEqual(
    [first],
  );
  await vi.waitFor(() => expect(comments.get().comments).toEqual([later]));
});

// The refusal answers only the retry: the first attempt may have arrived.
test.each(["not-admitted", "unconfirmed"] as const)(
  "a retry of an uncertain batch answered %s stays uncertain under the same delivery identity",
  async (outcome) => {
    const comments = pendingCommentsFor({}, "conversation");
    const comment = comments.add(onCrew);
    const submitText = vi
      .fn<HostSend>()
      .mockResolvedValueOnce("unconfirmed")
      .mockResolvedValueOnce(outcome)
      .mockResolvedValueOnce("admitted");
    comments.send(submitText);
    await vi.waitFor(() => expect(comments.get().sending).toBe("uncertain"));
    comments.send(submitText);
    await vi.waitFor(() => expect(submitText).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(comments.get().sending).toBe("uncertain"));
    comments.edit(comment.id, "Changed after the refusal.");
    expect(comments.get().comments).toEqual([comment]);
    comments.send(submitText);
    const firstId = submitText.mock.calls[0]?.[0].messageId;
    expect(firstId).toEqual(expect.any(String));
    expect(submitText.mock.calls[1]?.[0].messageId).toBe(firstId);
    expect(submitText.mock.calls[2]?.[0].messageId).toBe(firstId);
    await vi.waitFor(() => expect(comments.get().comments).toEqual([]));
  },
);

test("a retry of an uncertain batch answered not admitted, after a remount, stays uncertain under the same delivery identity", async () => {
  const net = {};
  pendingCommentsFor(net, "conversation").add(onCrew);
  const submitText = vi
    .fn<HostSend>()
    .mockResolvedValueOnce("unconfirmed")
    .mockResolvedValueOnce("not-admitted")
    .mockResolvedValueOnce("admitted");
  // A remounted bar reads the editor's same store.
  const comments = pendingCommentsFor(net, "conversation");
  comments.send(submitText);
  await vi.waitFor(() => expect(comments.get().sending).toBe("uncertain"));
  comments.send(submitText);
  await vi.waitFor(() => expect(submitText).toHaveBeenCalledTimes(2));
  await vi.waitFor(() => expect(comments.get().sending).toBe("uncertain"));
  comments.send(submitText);
  const firstId = submitText.mock.calls[0]?.[0].messageId;
  expect(submitText.mock.calls[2]?.[0].messageId).toBe(firstId);
  await vi.waitFor(() => expect(comments.get().comments).toEqual([]));
});

test("the composer follows the new conversation after Clear chat without sending old references", async () => {
  const net = createPetrinaut({
    document: createJsonDocHandle({ initial: { places: [], transitions: [] } }),
  }).definition;
  const submitText = vi.fn<HostSend>().mockResolvedValue("admitted");
  const context = { status: "ready" } as const;
  const { rerender } = render(
    <LedgerCommentsBar
      context={context}
      owner="before-clear"
      send={submitText}
      net={net}
    />,
  );
  const oldComments = pendingCommentsFor(net, "before-clear");
  act(() => {
    oldComments.add(onCrew);
  });
  expect(
    screen.getByRole("group", { name: "Ledger comments" }).textContent,
  ).toContain("1 comment on the Ledger");

  rerender(
    <LedgerCommentsBar
      context={context}
      owner="after-clear"
      send={submitText}
      net={net}
    />,
  );
  expect(screen.queryByRole("group", { name: "Ledger comments" })).toBeNull();
  expect(submitText).not.toHaveBeenCalled();
  const newComments = pendingCommentsFor(net, "after-clear");
  let added: ReturnType<typeof newComments.add> | undefined;
  act(() => {
    added = newComments.add({
      records: ["c1"],
      text: "A correction in the new conversation.",
    });
  });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(parseLedgerComments(submitText.mock.calls[0]?.[0].text ?? "")).toEqual(
    [added],
  );
  await waitFor(() =>
    expect(screen.queryByRole("group", { name: "Ledger comments" })).toBeNull(),
  );
  expect(oldComments.get().comments).toHaveLength(1);

  act(() => {
    newComments.add(onCrew);
  });
  fireEvent.click(screen.getByRole("button", { name: "Discard" }));
  expect(newComments.get().comments).toEqual([]);
});

test("Send is unavailable for an empty in-progress comment edit", () => {
  const net = createPetrinaut({
    document: createJsonDocHandle({ initial: { places: [], transitions: [] } }),
  }).definition;
  const context = { status: "ready" } as const;
  const send = vi.fn<HostSend>();
  const store = pendingCommentsFor(net, "owner");
  const comment = store.add(onCrew);
  render(
    <LedgerCommentsBar context={context} owner="owner" send={send} net={net} />,
  );
  act(() => {
    store.edit(comment.id, "   ");
  });
  expect(
    screen.getByRole("button", { name: "Send" }).hasAttribute("disabled"),
  ).toBe(true);
  store.send(send);
  expect(send).not.toHaveBeenCalled();
});
