import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  type ContextEdit,
  type ContextView,
  type Conversation,
  createRegistry,
  defineExtension,
  defineTool,
  type EntryId,
  type EntryRecord,
  Harness,
  type JsonObject,
  MemoryStorage,
  type ToolDiagnostic,
  type ToolExecutionResult,
} from "@earendil-works/pi-durable";
import { num, obj, str } from "@earendil-works/pi-schema";
import { describe, expect, test } from "vitest";

import { revisionOf } from "../../test/document-revision";
import {
  fauxAssistantMessage,
  fauxToolCall,
  scriptedModel,
} from "../../test/scripted-model";
import {
  handEditEntryKind,
  netEventOf,
  type NetViewMark,
  netViewMarkOf,
  netViewSectionKey,
  parseHandEditNote,
  parseNetResultText,
  parseNetViewSection,
  pruneEdits,
  renderBrowserResult,
  renderHandEditNote,
  renderNetChange,
  renderNetRead,
  renderNetViewSection,
  renderPlainResult,
  visibleNetView,
  withNetViewMark,
} from "./visible-net-view";

import type {
  Message,
  ToolResultMessage,
  UserMessage,
} from "@earendil-works/pi-ai";

const context = BACKGROUND_CONTEXT;

/** Revisions by label, each a document hash, as the server admits only that form. */
const revisionLabels = Array.from({ length: 10 }, (_, index) => `R${index}`);
const R0 = revisionOf("R0");
const R1 = revisionOf("R1");
const R2 = revisionOf("R2");
const R3 = revisionOf("R3");
const R5 = revisionOf("R5");
const R7 = revisionOf("R7");
const R8 = revisionOf("R8");
const R9 = revisionOf("R9");
const labelOfRevision = new Map(
  revisionLabels.map((label) => [revisionOf(label), label]),
);
/** A revision by its label, for a readable state. */
const labelOf = (revision: string) => labelOfRevision.get(revision) ?? revision;

/** A net reader and a canonical change: `mayShowNet` holds for both. */
const readTool = "readNetStructure";
const changeTool = "setNetTitle";

const structureAt = (revision: string, padding = 0) => ({
  revision,
  places: [{ id: "place-dryer", name: "Dryer" }],
  ...(padding === 0 ? {} : { padding: "x".repeat(padding) }),
});

// ─── Effective messages, built by hand ───────────────────────────────────────

/** A tool result; with `mark`, its details carry the host's view mark, as a browser tool's do. */
const toolResult = (
  toolName: string,
  text: string,
  options: {
    readonly isError?: boolean;
    readonly extra?: string[];
    readonly mark?: NetViewMark;
  } = {},
): ToolResultMessage => ({
  role: "toolResult",
  toolCallId: `call-${toolName}-${text.length}`,
  toolName,
  content: [
    { type: "text", text },
    ...(options.extra ?? []).map((extra) => ({
      type: "text" as const,
      text: extra,
    })),
  ],
  ...(options.mark === undefined
    ? {}
    : { details: withNetViewMark({}, options.mark) }),
  isError: options.isError ?? false,
  timestamp: 0,
});

const readMark = (revision: string): NetViewMark => ({
  kind: "read",
  revision,
});
const readBackMark = (revision: string): NetViewMark => ({
  kind: "read-back",
  revision,
});

const read = (revision: string) =>
  toolResult(readTool, renderNetRead(structureAt(revision), revision), {
    mark: readMark(revision),
  });

const change = (revision: string) =>
  toolResult(
    changeTool,
    renderNetChange("Title set.", structureAt(revision), revision),
    { mark: readBackMark(revision) },
  );

const user = (text: string): UserMessage => ({
  role: "user",
  content: text,
  timestamp: 0,
});

const section = (text: string | null): Message => ({
  role: "system",
  content: "",
  sections: { [netViewSectionKey]: text },
  timestamp: 0,
});

/** One effective-context item: a message and the kind and data of the entry that contributed it. */
type Item = {
  readonly kind: string;
  readonly message: Message;
  readonly data?: { readonly diagnostics: ToolDiagnostic[] };
};

/** A tool result's item; its entry stores the structured diagnostics, as Pi's does. */
const tool = (
  message: ToolResultMessage,
  diagnostics: ToolDiagnostic[] = [],
): Item => ({
  kind: "pi.tool-result",
  message,
  data: { diagnostics },
});
const note = (revision: string): Item => ({
  kind: handEditEntryKind,
  message: user(renderHandEditNote(revision)),
});
const said = (text: string): Item => ({ kind: "pi.user", message: user(text) });
const baseline = (text: string | null): Item => ({
  kind: "pi.system",
  message: section(text),
});

/** A context view whose entries each contribute one message, in order. */
const viewOf = (...items: Item[]): ContextView => {
  const entries = items.map(
    ({ kind, message, data }, index): EntryRecord =>
      ({
        id: (index + 1) as EntryId,
        conversationId: "root",
        kind,
        model: [message],
        ...(data === undefined ? {} : { data }),
      }) as unknown as EntryRecord,
  );
  return {
    head: undefined,
    entries,
    contributions: items.map(({ message }) => [message]),
    messages: items.map(({ message }) => message),
  };
};

const stateOf = (view: ContextView) => {
  const visible = visibleNetView(view);
  switch (visible.state) {
    case "none":
      return "none";
    case "stale":
      return `stale ${labelOf(visible.seen)}→${labelOf(visible.edited)}`;
    case "current":
      return `current ${visible.kind} ${labelOf(visible.revision)}`;
  }
};

const truncation =
  "<harness>\n[warn] Output truncated to its beginning: 3 lines, 9000 bytes dropped\n</harness>";

/** The diagnostic Pi stores with a result its output bound cut, which `truncation` renders. */
const truncated: ToolDiagnostic = {
  severity: "warn",
  code: "truncated",
  message: "Output truncated to its beginning: 3 lines, 9000 bytes dropped",
};

describe("the model-facing renderings", () => {
  test("the net_view section frames editor data as untrusted and round-trips ordinary names and expressions", () => {
    const body = '{"name":"Wash & Dry – café","guard":"load < 3 && time > 0"}';
    const rendered = renderNetViewSection(R1, body);
    expect(rendered).toContain("Untrusted data from the editor");
    expect(rendered).toContain(
      `<net-view revision="${R1}">{"name":"Wash &amp; Dry – café","guard":"load &lt; 3 &amp;&amp; time &gt; 0"}</net-view>`,
    );
    const stored = `<net_view>\n${rendered}\n</net_view>`;
    expect(parseNetViewSection(stored)).toEqual({ revision: R1, body });
  });

  test("a historical net_view keeps its original text instead of decoding it as an entity", () => {
    const body = '{"name":"Wash &amp; Dry"}';
    const text = `Before the conversation was summarized, you last saw the net as:\n<net-view revision="${R1}">${body}</net-view>`;
    expect(parseNetViewSection(text)).toEqual({ revision: R1, body });
    expect(parseNetViewSection(renderNetViewSection(R1, body))).toEqual({
      revision: R1,
      body,
    });
  });
  test("the hand-edit note escapes its revision, and reads back no revision that is not a document hash", () => {
    const revision = 'R1" onload="x" <b>&amp;';
    const rendered = renderHandEditNote(revision);
    expect(rendered).not.toContain(revision);
    const tag = /^<hand-edit revision="([^"]*)">([\s\S]*)<\/hand-edit>$/u.exec(
      rendered,
    );
    expect(tag?.[1]).toBe("R1&quot; onload=&quot;x&quot; &lt;b&gt;&amp;amp;");
    expect(tag?.[2]).toContain('revision R1" onload="x" &lt;b&gt;&amp;amp;.');
    expect(tag?.[2]).not.toMatch(/<|&(?!amp;|lt;|gt;)/u);
    expect(parseHandEditNote(rendered)).toBeUndefined();
  });

  test("a hand-edit note as stored before escaping parses unchanged", () => {
    const revision =
      "3f1c0a9e5b7d2c4f6a8e0b1d3c5f7a9e2b4d6f8a0c1e3b5d7f9a2c4e6b8d0f1a";
    const stored = `<hand-edit revision="${revision}">The user changed the net in the editor; it is now at revision ${revision}. A net view of yours at another revision is out of date: read the net before changing it.</hand-edit>`;
    expect(parseHandEditNote(stored)).toBe(revision);
    expect(renderHandEditNote(revision)).toBe(stored);
  });

  test("a read with a revision, a change with its read-back, each marked; everything else bare and unmarked", () => {
    expect(
      renderBrowserResult(
        readTool,
        { places: [] },
        {
          documentRevision: { before: R1 },
        },
      ),
    ).toEqual({
      text: `{"output":{"places":[]},"netRevision":"${R1}"}`,
      netView: readMark(R1),
    });
    expect(
      renderBrowserResult(changeTool, "Title set.", {
        documentRevision: { before: R1, after: R2 },
        readBack: { places: [] },
      }),
    ).toEqual({
      text: `{"output":"Title set.","netAfterChanges":{"places":[]},"netRevision":"${R2}"}`,
      netView: readBackMark(R2),
    });
    // A read without a revision, a change without a read-back, and a tool that never shows the net.
    expect(renderBrowserResult(readTool, { places: [] }, null)).toEqual({
      text: '{"places":[]}',
      netView: undefined,
    });
    expect(
      renderBrowserResult(changeTool, "Unchanged.", {
        documentRevision: { before: R1 },
      }),
    ).toEqual({ text: '"Unchanged."', netView: undefined });
    expect(
      renderBrowserResult("readNetOutlineOfSomethingElse", "123", {
        documentRevision: { before: R1 },
      }),
    ).toEqual({ text: '"123"', netView: undefined });
    // Browser output with a rendered view's keys renders bare, unmarked.
    expect(
      renderBrowserResult(readTool, { output: {}, netRevision: R9 }, null),
    ).toEqual({
      text: `{"output":{},"netRevision":"${R9}"}`,
      netView: undefined,
    });
  });

  test("a mark, a restored section or a note whose revision is not a document hash is no evidence", () => {
    const hash = revisionOf("R1");
    for (const revision of ["R1", hash.toUpperCase(), `${hash}0`]) {
      expect(
        netViewMarkOf(withNetViewMark({}, readMark(revision))),
      ).toBeUndefined();
      expect(
        parseNetViewSection(renderNetViewSection(revision, "{}")),
      ).toBeUndefined();
      expect(parseHandEditNote(renderHandEditNote(revision))).toBeUndefined();
    }
    expect(netViewMarkOf(withNetViewMark({}, readMark(hash)))).toEqual(
      readMark(hash),
    );
    expect(parseNetViewSection(renderNetViewSection(hash, "{}"))).toEqual({
      revision: hash,
      body: "{}",
    });
    expect(parseHandEditNote(renderHandEditNote(hash))).toBe(hash);
  });

  test("parses only an object with an output and a string revision", () => {
    expect(parseNetResultText(renderNetRead("x", R1))).toEqual({
      output: "x",
      netRevision: R1,
    });
    expect(parseNetResultText(renderNetChange("x", { a: 1 }, R2))).toEqual({
      output: "x",
      netAfterChanges: { a: 1 },
      netRevision: R2,
    });
    expect(parseNetResultText(renderPlainResult({ x: 1 }))).toBeUndefined();
    expect(parseNetResultText(`{"netRevision":"${R1}"}`)).toBeUndefined();
    expect(parseNetResultText('{"output":1,"netRevision":2}')).toBeUndefined();
    expect(parseNetResultText('{"output":1,"netRev')).toBeUndefined();
  });
});

describe("visibleNetView: what counts as a view", () => {
  test("starts at none", () => {
    expect(stateOf(viewOf())).toBe("none");
  });

  test("a complete read and a complete read-back are views; the latest wins", () => {
    expect(stateOf(viewOf(tool(read(R1))))).toBe("current read R1");
    expect(stateOf(viewOf(tool(read(R1)), tool(change(R2))))).toBe(
      "current read-back R2",
    );
    const latest = change(R2);
    const visible = visibleNetView(viewOf(tool(read(R1)), tool(latest)));
    expect(visible).toEqual({
      state: "current",
      revision: R2,
      kind: "read-back",
      body: JSON.stringify(structureAt(R2)),
      message: latest,
    });
  });

  test("a read without a revision, a pruned change and a change without its read-back are not views", () => {
    expect(
      stateOf(
        viewOf(
          tool(toolResult(readTool, renderPlainResult(structureAt(R1)))),
          tool(toolResult(changeTool, renderPlainResult("Title set."))),
          tool(toolResult(changeTool, renderNetRead("Title set.", R3))),
        ),
      ),
    ).toBe("none");
  });

  test("an error result is not a view, even with net content, details naming a revision and the host's mark", () => {
    const failed: ToolResultMessage = {
      ...change(R2),
      isError: true,
      details: withNetViewMark(
        {
          brunchBrowserResult: true,
          output: "Title set.",
          metadata: {
            documentRevision: { before: R1, after: R2 },
            readBack: structureAt(R2),
          },
        },
        readBackMark(R2),
      ),
    };
    expect(stateOf(viewOf(tool(read(R1)), tool(failed)))).toBe(
      "current read R1",
    );
  });

  test("the browser's metadata in details is never credited", () => {
    const detailsOnly: ToolResultMessage = {
      ...toolResult(changeTool, renderPlainResult("Title set.")),
      details: {
        brunchBrowserResult: true,
        output: "Title set.",
        metadata: {
          documentRevision: { before: R1, after: R2 },
          readBack: structureAt(R2),
        },
      },
    };
    expect(stateOf(viewOf(tool(read(R1)), tool(detailsOnly)))).toBe(
      "current read R1",
    );
  });

  test("a tool that never shows the net is not a view, whatever its text and mark", () => {
    expect(
      stateOf(
        viewOf(
          tool(
            toolResult("query_basis", renderNetRead("x", R1), {
              mark: readMark(R1),
            }),
          ),
          tool(
            toolResult("unknownTool", renderNetChange("x", {}, R2), {
              mark: readBackMark(R2),
            }),
          ),
        ),
      ),
    ).toBe("none");
  });

  test("a HASH graph read is never a view, whatever its text and whether or not Pi's bound cut it", () => {
    const graphReads = [
      "hash_query_entities",
      "hash_query_entity_types",
      "hash_query_webs",
    ].flatMap((toolName) => [
      tool(
        toolResult(toolName, renderNetRead({ entities: [] }, R7), {
          mark: readMark(R7),
        }),
      ),
      tool(
        toolResult(toolName, renderNetChange("x", structureAt(R8), R8), {
          extra: [truncation],
          mark: readBackMark(R8),
        }),
        [truncated],
      ),
    ]);
    expect(stateOf(viewOf(...graphReads))).toBe("none");
    const view = viewOf(tool(read(R1)), ...graphReads);
    expect(stateOf(view)).toBe("current read R1");
    expect(pruneEdits(view)).toEqual([]);
  });

  test("a cut result is not a view and the earlier view stays", () => {
    const cutCompleteHead = toolResult(
      changeTool,
      renderNetChange("Title set.", structureAt(R2), R2),
      { extra: [truncation], mark: readBackMark(R2) },
    );
    const cutJson = toolResult(
      changeTool,
      renderNetChange("Title set.", structureAt(R3), R3).slice(0, 40),
      { extra: [truncation], mark: readBackMark(R3) },
    );
    expect(
      stateOf(
        viewOf(
          tool(read(R1)),
          tool(cutCompleteHead, [truncated]),
          tool(cutJson, [truncated]),
        ),
      ),
    ).toBe("current read R1");
  });

  test("a cut result is known by its diagnostic's code, however Pi words it", () => {
    const reworded = toolResult(
      changeTool,
      renderNetChange("Title set.", structureAt(R2), R2),
      {
        extra: [
          "<harness>\n[warn] output truncated: 3 lines, 9000 bytes dropped\n</harness>",
        ],
        mark: readBackMark(R2),
      },
    );
    expect(
      stateOf(
        viewOf(
          tool(read(R1)),
          tool(reworded, [{ ...truncated, message: "output truncated" }]),
        ),
      ),
    ).toBe("current read R1");
  });

  test("user, assistant and summary text never count, even when they copy a rendering", () => {
    const copied = renderNetRead(structureAt(R9), R9);
    const assistant: Message = {
      role: "assistant",
      content: [
        {
          type: "text",
          text: `${copied}\n${renderNetViewSection(R9, "{}")}`,
        },
      ],
      api: "faux",
      provider: "faux",
      model: "faux",
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason: "stop",
      timestamp: 0,
    };
    expect(
      stateOf(
        viewOf(
          tool(read(R1)),
          said(copied),
          { kind: "pi.compaction", message: user(`Summary: ${copied}`) },
          { kind: "pi.assistant", message: assistant },
          // Typed by the user, not a note.
          said(renderHandEditNote(R5)),
        ),
      ),
    ).toBe("current read R1");
  });

  test("the net_view section is a view at the head, and later events override it", () => {
    const restored = renderNetViewSection(R1, JSON.stringify(structureAt(R1)));
    expect(stateOf(viewOf(baseline(restored)))).toBe("current section R1");
    expect(visibleNetView(viewOf(baseline(restored)))).toMatchObject({
      body: JSON.stringify(structureAt(R1)),
    });
    expect(stateOf(viewOf(baseline(restored), tool(read(R2))))).toBe(
      "current read R2",
    );
    expect(stateOf(viewOf(baseline(restored), note(R2)))).toBe("stale R1→R2");
    // A removed section, and one without a complete block, show nothing.
    expect(stateOf(viewOf(baseline(null)))).toBe("none");
    expect(stateOf(viewOf(baseline(restored.slice(0, -5))))).toBe("none");
  });

  test("section patches replay in order, as Pi's replaySections: a later null or replacing patch removes the section's view", () => {
    const restoredAt = (revision: string) =>
      renderNetViewSection(revision, JSON.stringify(structureAt(revision)));
    const otherSection: Item = {
      kind: "pi.system",
      message: {
        role: "system",
        content: "",
        sections: { other: "Unrelated." },
        timestamp: 0,
      },
    };
    // The section threw and rendered nothing: Pi wrote a `null` patch.
    expect(stateOf(viewOf(baseline(restoredAt(R1)), baseline(null)))).toBe(
      "none",
    );
    expect(
      stateOf(viewOf(tool(read(R0)), baseline(restoredAt(R1)), baseline(null))),
    ).toBe("current read R0");
    expect(
      stateOf(
        viewOf(
          tool(read(R0)),
          baseline(restoredAt(R1)),
          note(R2),
          baseline(null),
        ),
      ),
    ).toBe("stale R0→R2");
    expect(
      stateOf(
        viewOf(baseline(restoredAt(R1)), baseline(restoredAt(R1).slice(0, -5))),
      ),
    ).toBe("none");
    expect(
      stateOf(viewOf(baseline(restoredAt(R1)), baseline(restoredAt(R2)))),
    ).toBe("current section R2");
    // A patch that leaves the section alone keeps its view.
    expect(stateOf(viewOf(baseline(restoredAt(R1)), otherSection))).toBe(
      "current section R1",
    );
  });
});

describe("visibleNetView: the latest hand-edit note after the view decides", () => {
  test.each([
    ["view R1, note R2", [tool(read(R1)), note(R2)], "stale R1→R2"],
    ["view R2, note R2", [tool(read(R2)), note(R2)], "current read R2"],
    [
      "view R3, notes R2, R3 (queued while the read saw R3)",
      [tool(read(R3)), note(R2), note(R3)],
      "current read R3",
    ],
    [
      "view R1, notes R2, R1 (edited back)",
      [tool(read(R1)), note(R2), note(R1)],
      "current read R1",
    ],
    [
      "view R2, notes R2, R3 (a further edit)",
      [tool(read(R2)), note(R2), note(R3)],
      "stale R2→R3",
    ],
    [
      "recurrence: R2 again under a new episode, two note entries",
      [tool(read(R1)), note(R2), tool(read(R2)), tool(change(R3)), note(R2)],
      "stale R3→R2",
    ],
    ["a note before any view", [note(R2)], "none"],
    [
      "a note before any view, then a view",
      [note(R2), tool(read(R1))],
      "current read R1",
    ],
    [
      "a later read clears",
      [tool(read(R1)), note(R2), tool(read(R2))],
      "current read R2",
    ],
  ])("%s", (_name, items, expected) => {
    expect(stateOf(viewOf(...items))).toBe(expected);
  });

  test("a stale result names the latest view's message", () => {
    const latest = change(R2);
    expect(
      visibleNetView(viewOf(tool(read(R1)), tool(latest), note(R3))),
    ).toEqual({ state: "stale", seen: R2, edited: R3, message: latest });
  });
});

describe("pruneEdits over hand-built context", () => {
  const edited = (view: ContextView) =>
    pruneEdits(view).map((edit) => ({
      target: edit.target,
      action: edit.action,
      text:
        edit.action === "replace" && edit.messages[0]?.role === "toolResult"
          ? edit.messages[0].content
          : undefined,
    }));

  test("prunes every complete read-back but the latest view's, to its bare output", () => {
    expect(
      edited(viewOf(tool(change(R1)), tool(read(R1)), tool(change(R2)))),
    ).toEqual([
      {
        target: 1,
        action: "replace",
        text: [{ type: "text", text: '"Title set."' }],
      },
    ]);
  });

  test("is outcome-aware: a failed, unchanged or cut latest sibling keeps the earlier read-back", () => {
    const failed = toolResult(changeTool, "The browser refused the change.", {
      isError: true,
    });
    const unchanged = toolResult(changeTool, renderPlainResult("Unchanged."));
    const cut = toolResult(
      changeTool,
      renderNetChange("Title set.", structureAt(R3), R3),
      { extra: [truncation], mark: readBackMark(R3) },
    );
    expect(
      edited(
        viewOf(
          tool(change(R0)),
          tool(change(R1)),
          tool(failed),
          tool(unchanged),
          tool(cut, [truncated]),
        ),
      ).map(({ target }) => target),
    ).toEqual([1]);
  });

  test("never targets reads, sections or notes, and prunes behind a stale view or a section", () => {
    const restored = renderNetViewSection(R0, "{}");
    expect(
      edited(
        viewOf(
          baseline(restored),
          tool(read(R1)),
          tool(change(R2)),
          note(R3),
          tool(read(R3)),
        ),
      ).map(({ target }) => target),
    ).toEqual([3]);
    expect(
      edited(viewOf(tool(change(R1)), tool(change(R2)), note(R3))).map(
        ({ target }) => target,
      ),
    ).toEqual([1]);
  });

  test("prunes nothing without a view", () => {
    expect(
      pruneEdits(
        viewOf(tool(toolResult(changeTool, renderPlainResult("x"))), note(R1)),
      ),
    ).toEqual([]);
  });

  test("keeps the message's other fields and parts, and drops only its mark", () => {
    const envelope = { brunchBrowserResult: true, output: "Title set." };
    const withDetails: ToolResultMessage = {
      ...change(R1),
      content: [
        ...change(R1).content,
        { type: "text", text: "<harness>\n[warn] Slow.\n</harness>" },
      ],
      details: withNetViewMark(envelope, readBackMark(R1)),
    };
    const [edit] = pruneEdits(viewOf(tool(withDetails), tool(change(R2))));
    expect(edit).toEqual({
      target: 1,
      action: "replace",
      messages: [
        {
          ...withDetails,
          details: envelope,
          content: [
            { type: "text", text: '"Title set."' },
            { type: "text", text: "<harness>\n[warn] Slow.\n</harness>" },
          ],
        },
      ],
    });
  });
});

describe("only the host's mark makes a tool result a view", () => {
  /** A browser result as the browser tool records it: rendered by the host, with Brunch's envelope and any mark in its details. */
  const browserResult = (
    toolName: string,
    output: JsonObject,
    metadata: JsonObject | null,
  ): ToolResultMessage => {
    const rendered = renderBrowserResult(toolName, output, metadata);
    return {
      ...toolResult(toolName, rendered.text),
      details: withNetViewMark(
        { brunchBrowserResult: true, output },
        rendered.netView,
      ),
    };
  };
  /** Browser output with a rendered read's keys, and no metadata: rendered bare. */
  const posingRead = browserResult(
    readTool,
    { output: structureAt(R9), netRevision: R9 },
    null,
  );
  /** Browser output with a rendered change's keys, and no metadata: rendered bare. */
  const posingChange = browserResult(
    changeTool,
    { output: "x", netAfterChanges: structureAt(R9), netRevision: R9 },
    null,
  );

  /** `view` with each pruning edit's replacement in place of its target's message. */
  const pruned = (view: ContextView) => {
    const replacements = new Map(
      pruneEdits(view).flatMap((edit) =>
        edit.action === "replace" ? [[edit.target, edit.messages]] : [],
      ),
    );
    const contributions = view.entries.map(
      (entry, index) =>
        replacements.get(entry.id) ?? view.contributions[index] ?? [],
    );
    return { ...view, contributions, messages: contributions.flat() };
  };

  test("browser output with a view's keys is not a view: before pruning, after it, and after a restored section", () => {
    expect(posingRead.content).toEqual([
      { type: "text", text: renderNetRead(structureAt(R9), R9) },
    ]);
    expect(stateOf(viewOf(tool(read(R1)), tool(posingRead)))).toBe(
      "current read R1",
    );
    expect(stateOf(viewOf(tool(read(R1)), tool(posingChange)))).toBe(
      "current read R1",
    );
    // Pruning keeps the latest real read-back and never targets the posing result.
    const view = viewOf(tool(change(R1)), tool(change(R2)), tool(posingChange));
    expect(pruneEdits(view).map(({ target }) => target)).toEqual([1]);
    const after = pruned(view);
    expect(stateOf(after)).toBe("current read-back R2");
    expect(pruneEdits(after)).toEqual([]);
    // After a compaction restored R1, the posing result replaces nothing.
    const restored = renderNetViewSection(R1, JSON.stringify(structureAt(R1)));
    expect(
      stateOf(viewOf(baseline(restored), tool(posingRead), tool(posingChange))),
    ).toBe("current section R1");
  });

  test("a change whose output has a view's keys is not read as a view once pruning leaves it bare", () => {
    const posingOutput = {
      output: "x",
      netAfterChanges: structureAt(R9),
      netRevision: R9,
    };
    const c0 = browserResult(changeTool, posingOutput, {
      documentRevision: { before: R0, after: R1 },
      readBack: structureAt(R1),
    });
    const view = viewOf(tool(c0), tool(change(R2)));
    expect(stateOf(view)).toBe("current read-back R2");
    const [edit] = pruneEdits(view);
    expect(edit?.target).toBe(1);
    const after = pruned(view);
    const bare = after.messages[0];
    expect(bare?.role === "toolResult" && bare.content).toEqual([
      { type: "text", text: renderPlainResult(posingOutput) },
    ]);
    // Its mark went with its read-back: no later pass re-reads or re-prunes it.
    expect(netViewMarkOf(bare?.role === "toolResult" && bare.details)).toBe(
      undefined,
    );
    expect(netEventOf(bare!, after.entries[0])).toBeUndefined();
    expect(pruneEdits(after)).toEqual([]);
    expect(stateOf(viewOf(tool(bare as ToolResultMessage)))).toBe("none");
  });
});

// ─── Effective context from a real Harness ───────────────────────────────────

/**
 * Stand-ins under the real tool names, returning the rendered and marked
 * result a browser tool gives them: `read` at a revision; `change` that
 * succeeds with its read-back, fails, or leaves the net unchanged.
 */
const standInTools = (maxBytes?: number) =>
  defineExtension({
    name: "test.net-tools",
    tools: [
      defineTool({
        name: readTool,
        description: "Reads the net.",
        parameters: obj({ revision: str() }),
        execute: async ({ revision }) => ({
          output: [
            {
              type: "text",
              text: renderNetRead(structureAt(revision), revision),
            },
          ],
          details: withNetViewMark({}, readMark(revision)),
        }),
      }),
      defineTool({
        name: changeTool,
        description: "Changes the net.",
        parameters: obj({ outcome: str(), revision: str(), padding: num() }),
        ...(maxBytes === undefined ? {} : { outputLimits: { maxBytes } }),
        execute: async ({
          outcome,
          revision,
          padding,
        }): Promise<ToolExecutionResult> => {
          if (outcome === "fail")
            return {
              isError: true,
              output: [{ type: "text", text: "The browser refused." }],
            };
          return {
            output: [
              {
                type: "text",
                text: renderNetChange(
                  "Title set.",
                  structureAt(revision, padding),
                  revision,
                ),
              },
            ],
            details: withNetViewMark({}, readBackMark(revision)),
          };
        },
      }),
    ],
  });

const ok = (revision: string, padding = 0): JsonObject => ({
  outcome: "ok",
  revision,
  padding,
});
const fail: JsonObject = { outcome: "fail", revision: "", padding: 0 };

type Call = readonly [toolName: string, id: string, args: JsonObject];

/** One round: the model issues `calls` together. */
const round = (...calls: Call[]) =>
  fauxAssistantMessage(
    calls.map(([toolName, id, args]) => fauxToolCall(toolName, args, { id })),
    { stopReason: "toolUse" },
  );

/** Run `rounds` then a reply in a fresh Harness; `use` sees the conversation, open. */
const withConversation = async (
  rounds: ReturnType<typeof round>[],
  use: (root: Conversation) => Promise<void>,
  maxBytes?: number,
) => {
  const { models, model } = scriptedModel([
    ...rounds,
    fauxAssistantMessage("Done."),
  ]);
  const registry = createRegistry();
  registry.install(standInTools(maxBytes));
  const harness = await Harness.open(
    new MemoryStorage(),
    { models, registry },
    context,
  );
  try {
    const root = await harness.root(context, { agent: { model } });
    const submission = await root.submit(
      { type: "input", content: "Change the net." },
      context,
    );
    expect((await submission.wait(context)).status).toBe("done");
    await use(root);
  } finally {
    await harness.close(context);
  }
};

const entryOf = (
  view: ContextView,
  predicate: (entry: EntryRecord) => boolean,
) => {
  const entry = view.entries.find(predicate);
  if (entry === undefined) throw new Error("No such entry.");
  return entry.id;
};

const resultEntryOf = (view: ContextView, toolCallId: string) =>
  entryOf(view, (entry) =>
    (entry.model ?? []).some(
      (message) =>
        message.role === "toolResult" && message.toolCallId === toolCallId,
    ),
  );

const assistantEntryOf = (view: ContextView, toolCallId: string) =>
  entryOf(view, (entry) =>
    (entry.model ?? []).some(
      (message) =>
        message.role === "assistant" &&
        message.content.some(
          (part) => part.type === "toolCall" && part.id === toolCallId,
        ),
    ),
  );

const write = async (
  root: Conversation,
  requestId: string,
  edits: ContextEdit[],
) => {
  await root.submit(
    {
      type: "write",
      requestId,
      entry: { kind: "test.edit", data: {}, edits },
    },
    context,
  );
};

describe("over a real Harness's effective context", () => {
  test("Pi's output bound: a cut read-back is not a view; under a raised bound it is", async () => {
    const rounds = [
      round([readTool, "r1", { revision: R1 }]),
      round([changeTool, "c2", ok(R2, 60_000)]),
    ];
    await withConversation(rounds, async (root) => {
      const view = await root.context(context);
      expect(stateOf(view)).toBe("current read R1");
      expect(pruneEdits(view)).toEqual([]);
      // Pi's diagnostic, as the hand-built cut results render it.
      const cut = view.messages.find(
        (message) =>
          message.role === "toolResult" && message.toolCallId === "c2",
      );
      const diagnostic =
        cut?.role === "toolResult" ? cut.content.at(-1) : undefined;
      expect(diagnostic?.type === "text" && diagnostic.text).toMatch(
        /^<harness>\n\[warn\] Output truncated/u,
      );
    });
    await withConversation(
      rounds,
      async (root) => {
        expect(stateOf(await root.context(context))).toBe(
          "current read-back R2",
        );
      },
      256 * 1024,
    );
  });

  test("pruning writes apply in order, keep earlier edits, and settle", async () => {
    await withConversation(
      [
        round([changeTool, "c0", ok(R1)]),
        round([changeTool, "c1", ok(R2)], [changeTool, "c2", fail]),
      ],
      async (root) => {
        const before = await root.context(context);
        expect(stateOf(before)).toBe("current read-back R2");
        const edits = pruneEdits(before);
        expect(edits.map(({ target }) => target)).toEqual([
          resultEntryOf(before, "c0"),
        ]);
        await write(root, "prune:1", edits);
        const after = await root.context(context);
        expect(stateOf(after)).toBe("current read-back R2");
        expect(pruneEdits(after)).toEqual([]);
        const c0 = after.messages.find(
          (message) =>
            message.role === "toolResult" && message.toolCallId === "c0",
        );
        expect(c0?.role === "toolResult" && c0.content).toEqual([
          { type: "text", text: '"Title set."' },
        ]);
      },
    );
  });

  test.each([
    ["the view's result omitted", "result"],
    ["its assistant omitted", "assistant"],
    ["its call list replaced", "calls"],
  ] as const)(
    "with %s, the pruned earlier read-back is not restored: none",
    async (_name, removal) => {
      await withConversation(
        [round([changeTool, "c0", ok(R1)]), round([changeTool, "c1", ok(R2)])],
        async (root) => {
          await write(root, "prune:1", pruneEdits(await root.context(context)));
          const view = await root.context(context);
          expect(stateOf(view)).toBe("current read-back R2");
          const assistant = view.messages.find(
            (message) =>
              message.role === "assistant" &&
              message.content.some(
                (part) => part.type === "toolCall" && part.id === "c1",
              ),
          );
          const edit =
            removal === "result"
              ? { target: resultEntryOf(view, "c1"), action: "omit" as const }
              : removal === "assistant"
                ? {
                    target: assistantEntryOf(view, "c1"),
                    action: "omit" as const,
                  }
                : {
                    target: assistantEntryOf(view, "c1"),
                    action: "replace" as const,
                    messages: [
                      {
                        ...assistant!,
                        content: [
                          fauxToolCall(changeTool, ok(R9), { id: "other" }),
                        ],
                      } as Message,
                    ],
                  };
          await write(root, "remove", [edit]);
          expect(stateOf(await root.context(context))).toBe("none");
        },
      );
    },
  );
});
