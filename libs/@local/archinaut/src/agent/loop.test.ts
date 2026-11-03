import { describe, expect, it } from "vitest";

import { openBundle } from "./bundle-reader";
import { writeFixtureBundle } from "./fixture";
import { citationsOf, runTurn, toolSpecOf, type AgentEvent } from "./loop";
import { createDefaultRegistry } from "./model/providers";
import { answer, callTools, scriptedProviders } from "./testing";
import { createTools, type RenderedView } from "./tools";

import type { AgentMessage } from "./model/provider";

const system = { rules: "Cite.", reference: "# Fixture" };

describe("a turn", () => {
  it("runs the tools a model calls, in one step, and returns what the turn added", async () => {
    const bundle = await openBundle(await writeFixtureBundle());
    const views: RenderedView[] = [];
    const tools = createTools({
      bundle,
      guard: null,
      onView: (view) => views.push(view),
    });
    const { factory, seen } = scriptedProviders({
      plan: (request) =>
        request.messages.length === 1
          ? callTools(
              {
                name: "search_docs",
                input: { query: "host implements handle" },
              },
              {
                name: "render_view",
                input: { view: { kind: "interface", id: "doc-handle" } },
              },
            )
          : answer(
              "Hosts implement it [architecture/core/handle#host-integration].",
            ),
    });
    const provider = factory.create({
      model: "plan",
      credential: null,
      effort: "medium",
    });
    const events: AgentEvent[] = [];
    const user: AgentMessage = {
      role: "user",
      parts: [{ type: "text", text: "Who implements the handle?" }],
    };
    const added = await runTurn({
      provider,
      system,
      messages: [user],
      tools,
      emit: (event) => events.push(event),
    });

    expect(added.map((message) => message.role)).toEqual([
      "assistant",
      "user",
      "assistant",
    ]);
    expect(added[1]?.parts.map((part) => part.type)).toEqual([
      "tool-result",
      "tool-result",
    ]);
    expect(events.map((event) => event.type)).toEqual([
      "tool-call",
      "tool-call",
      "tool-result",
      "tool-result",
      "text",
      "done",
    ]);
    const search = events.find(
      (event) => event.type === "tool-result" && event.name === "search_docs",
    );
    expect(
      search?.type === "tool-result" &&
        (search.output as { id: string }[])[0]?.id,
    ).toBe("architecture/core/handle#host-integration");
    expect(views[0]?.graph.title).toBe("DocHandle and its parties");
    expect(seen[1]?.request.messages).toHaveLength(3);
  });

  it("returns a bad tool input to the model as an error, not a crash", async () => {
    const bundle = await openBundle(await writeFixtureBundle());
    const { factory } = scriptedProviders({
      bad: (request) =>
        request.messages.length === 1
          ? callTools({
              name: "render_view",
              input: { view: { kind: "orbit" } },
            })
          : answer("Sorry."),
    });
    const events: AgentEvent[] = [];
    await runTurn({
      provider: factory.create({
        model: "bad",
        credential: null,
        effort: "medium",
      }),
      system,
      messages: [{ role: "user", parts: [{ type: "text", text: "Draw" }] }],
      tools: createTools({ bundle, guard: null }),
      emit: (event) => events.push(event),
    });
    expect(events.find((event) => event.type === "tool-result")).toMatchObject({
      isError: true,
    });
  });

  it("answers offline with cited sections and no model", async () => {
    const bundle = await openBundle(await writeFixtureBundle());
    const offline = createDefaultRegistry().resolve(
      "offline/search",
      "medium",
      {},
    );
    if (!offline.ok) {
      throw new Error(offline.reason);
    }
    const events: AgentEvent[] = [];
    const added = await runTurn({
      provider: offline.provider,
      system,
      messages: [
        { role: "user", parts: [{ type: "text", text: "host handle" }] },
      ],
      tools: createTools({ bundle, guard: null }),
      emit: (event) => events.push(event),
    });
    const text = added.at(-1)?.parts[0];
    expect(text?.type === "text" && citationsOf(text.text)).toContain(
      "architecture/core/handle#host-integration",
    );
    expect(events.at(-1)).toMatchObject({
      type: "done",
      model: "offline/search",
      stopReason: "end",
    });
  });

  it("draws offline, taking the first suggestion for a loose name", async () => {
    const bundle = await openBundle(await writeFixtureBundle());
    const offline = createDefaultRegistry().resolve(
      "offline/search",
      "medium",
      {},
    );
    if (!offline.ok) {
      throw new Error(offline.reason);
    }
    const views: string[] = [];
    const events: AgentEvent[] = [];
    const added = await runTurn({
      provider: offline.provider,
      system,
      messages: [
        {
          role: "user",
          parts: [{ type: "text", text: "Draw the layers around handle." }],
        },
      ],
      tools: createTools({
        bundle,
        guard: null,
        onView: (view) => views.push(view.graph.title),
      }),
      emit: (event) => events.push(event),
    });
    expect(
      events
        .filter((event) => event.type === "tool-call")
        .map((event) => event.type === "tool-call" && event.input),
    ).toEqual([
      { view: { kind: "neighbourhood", focus: "handle" } },
      { view: { kind: "neighbourhood", focus: "core.handle" } },
    ]);
    expect(views).toHaveLength(1);
    const text = added.at(-1)?.parts[0];
    expect(text?.type === "text" && text.text).toMatch(/^Drew /u);
  });

  it("gives every tool an object schema at the root, as the APIs require", async () => {
    const bundle = await openBundle(await writeFixtureBundle());
    const { createEditGuard } = await import("./edit-guard");
    const tools = createTools({
      bundle,
      guard: createEditGuard({ root: "/repo", allowedDirectories: ["libs"] }),
    });
    expect(
      tools.map((tool) => [tool.name, toolSpecOf(tool).inputSchema.type]),
    ).toEqual([
      ["search_docs", "object"],
      ["read_page", "object"],
      ["read_model", "object"],
      ["render_view", "object"],
      ["read_source", "object"],
      ["propose_edit", "object"],
    ]);
  });

  it("reads citations out of an answer", () => {
    expect(
      citationsOf(
        "See [architecture/core] and [maintaining/declaring-layers#with-a-readme], not [x y].",
      ),
    ).toEqual([
      "architecture/core",
      "maintaining/declaring-layers#with-a-readme",
    ]);
  });
});
