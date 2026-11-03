import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { writeFixtureBundle } from "../fixture";
import { anthropicProviders } from "../model/providers/anthropic";
import { offlineProviders } from "../model/providers/offline";
import { createModelRegistry } from "../model/registry";
import { answer, callTools, scriptedProviders, type Script } from "../testing";
import {
  agentApiPrefix,
  createAgentHandler,
  type AgentServerMode,
  type ServerEvent,
} from "./handler";

const origin = "http://localhost:4322";

const setup = async (
  mode: AgentServerMode,
  scripts: Record<string, Script> = {},
) => {
  const scripted = scriptedProviders(scripts);
  const handler = createAgentHandler({
    mode,
    bundleRoot: await writeFixtureBundle(),
    registry: createModelRegistry([
      anthropicProviders,
      offlineProviders,
      scripted.factory,
    ]),
    credentials: {},
    model: "offline/search",
  });
  const call = (
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ) =>
    handler(
      new Request(`${origin}${agentApiPrefix}${path}`, {
        method,
        headers: { "content-type": "application/json", ...headers },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );
  const ask = async (
    conversation: string,
    body: object,
  ): Promise<{ status: number; events: ServerEvent[] }> => {
    const response = await call(
      "POST",
      `/conversations/${conversation}/messages`,
      body,
    );
    const text = await response.text();
    return {
      status: response.status,
      events: response.headers.get("content-type")?.includes("ndjson")
        ? text
            .trim()
            .split("\n")
            .map((line) => JSON.parse(line) as ServerEvent)
        : [JSON.parse(text) as ServerEvent],
    };
  };
  const newConversation = async (): Promise<string> =>
    ((await (await call("POST", "/conversations")).json()) as { id: string })
      .id;
  return { call, ask, newConversation, seen: scripted.seen };
};

describe("the agent API", () => {
  it("runs a turn as NDJSON events and keeps the conversation", async () => {
    const api = await setup({
      kind: "dev",
      root: "/repo",
      editableDirectories: ["docs"],
    });
    const id = await api.newConversation();
    const { status, events } = await api.ask(id, { text: "host handle" });
    expect(status).toBe(200);
    expect(events.map((event) => event.type)).toEqual([
      "tool-call",
      "tool-result",
      "text",
      "done",
    ]);
    const stored = (await (
      await api.call("GET", `/conversations/${id}`)
    ).json()) as { messages: unknown[] };
    expect(stored.messages).toHaveLength(4);
  });

  it("switches models through the settings, and per message, within one conversation", async () => {
    const api = await setup(
      { kind: "dev", root: "/repo", editableDirectories: ["docs"] },
      { echo: (request) => answer(`seen ${request.messages.length} messages`) },
    );
    const id = await api.newConversation();
    await api.ask(id, { text: "host handle" });
    const changed = await api.call("PUT", "/settings", {
      model: "scripted/echo",
      effort: "low",
    });
    expect(await changed.json()).toMatchObject({
      model: "scripted/echo",
      effort: "low",
      mode: "dev",
    });
    const second = await api.ask(id, { text: "and now?" });
    // The scripted model reads the offline model's turn: four messages, then this one.
    expect(second.events.find((event) => event.type === "text")).toMatchObject({
      delta: "seen 5 messages",
    });
    const third = await api.ask(id, {
      text: "offline again",
      model: "offline/search",
    });
    expect(third.events.at(-1)).toMatchObject({
      type: "done",
      model: "offline/search",
    });
  });

  it("holds keys it never returns, and refuses a model whose key is missing", async () => {
    const api = await setup({
      kind: "dev",
      root: "/repo",
      editableDirectories: ["docs"],
    });
    const id = await api.newConversation();
    const missing = await api.ask(id, {
      text: "q",
      model: "anthropic/claude-opus-5-5",
    });
    expect(missing.status).toBe(400);
    expect(missing.events[0]).toMatchObject({
      error: expect.stringContaining("ANTHROPIC_API_KEY"),
    });
    const settings = await (
      await api.call("PUT", "/settings", {
        credentials: { anthropic: "sk-secret" },
      })
    ).json();
    expect(settings).toMatchObject({ keys: { anthropic: true } });
    expect(JSON.stringify(settings)).not.toContain("sk-secret");
    const models = (await (await api.call("GET", "/models")).json()) as {
      provider: string;
      ready: boolean;
    }[];
    expect(models.find((entry) => entry.provider === "anthropic")?.ready).toBe(
      true,
    );
  });

  it("answers only this machine under dev", async () => {
    const api = await setup({
      kind: "dev",
      root: "/repo",
      editableDirectories: ["docs"],
    });
    expect(
      (
        await api.call("GET", "/settings", undefined, {
          origin: "https://evil.example",
        })
      ).status,
    ).toBe(403);
    const handler = createAgentHandler({
      mode: { kind: "dev", root: "/repo", editableDirectories: [] },
      bundleRoot: await writeFixtureBundle(),
      registry: createModelRegistry([offlineProviders]),
      credentials: {},
    });
    expect(
      (
        await handler(
          new Request(`http://docs.example.com${agentApiPrefix}/settings`),
        )
      ).status,
    ).toBe(403);
  });

  it("defaults a published server to a model it offers", async () => {
    const handler = createAgentHandler({
      mode: { kind: "published", allowedModels: ["offline/search"] },
      bundleRoot: await writeFixtureBundle(),
      registry: createModelRegistry([anthropicProviders, offlineProviders]),
      credentials: {},
      model: "anthropic/claude-opus-5-5",
    });
    const settings = (await (
      await handler(new Request(`${origin}${agentApiPrefix}/settings`))
    ).json()) as { model: string };
    expect(settings.model).toBe("offline/search");
  });

  it("fixes settings, models and edits when published", async () => {
    const api = await setup({
      kind: "published",
      allowedModels: ["offline/search"],
    });
    expect(
      (await api.call("PUT", "/settings", { model: "scripted/echo" })).status,
    ).toBe(403);
    const id = await api.newConversation();
    expect(
      (await api.ask(id, { text: "q", model: "anthropic/claude-opus-5-5" }))
        .status,
    ).toBe(403);
    const models = (await (await api.call("GET", "/models")).json()) as {
      provider: string;
    }[];
    expect(models.map((entry) => entry.provider)).toEqual(["offline"]);
    expect(
      (await api.call("POST", `/conversations/${id}/proposals/x/accept`))
        .status,
    ).toBe(403);
  });

  it("proposes an edit, writes it on accept, and refuses a stale one", async () => {
    const repo = await mkdtemp(join(tmpdir(), "archinaut-repo-"));
    await mkdir(join(repo, "docs"), { recursive: true });
    await writeFile(join(repo, "docs/guide.mdx"), "# Guide\n");
    const propose =
      (after: string): Script =>
      (request) =>
        request.messages.at(-1)?.parts[0]?.type === "text"
          ? callTools({
              name: "propose_edit",
              input: {
                path: "docs/guide.mdx",
                before: "# Guide\n",
                after,
                reason: "Say more.",
              },
            })
          : answer("Proposed.");
    const api = await setup(
      { kind: "dev", root: repo, editableDirectories: ["docs"] },
      {
        first: propose("# Guide\n\nMore.\n"),
        second: propose("# Guide\n\nOther.\n"),
      },
    );
    const id = await api.newConversation();
    const { events } = await api.ask(id, {
      text: "improve the guide",
      model: "scripted/first",
    });
    const proposal = events.find((event) => event.type === "proposal");
    expect(proposal).toMatchObject({
      proposal: { path: "docs/guide.mdx", status: "open" },
    });
    const pid = proposal?.type === "proposal" ? proposal.proposal.id : "";
    const stale = (
      await api.ask(id, { text: "again", model: "scripted/second" })
    ).events.find((event) => event.type === "proposal");

    const accepted = await api.call(
      "POST",
      `/conversations/${id}/proposals/${pid}/accept`,
    );
    expect(accepted.status).toBe(200);
    expect(await readFile(join(repo, "docs/guide.mdx"), "utf8")).toBe(
      "# Guide\n\nMore.\n",
    );
    expect(
      (await api.call("POST", `/conversations/${id}/proposals/${pid}/accept`))
        .status,
    ).toBe(409);

    const staleId = stale?.type === "proposal" ? stale.proposal.id : "";
    const refused = await api.call(
      "POST",
      `/conversations/${id}/proposals/${staleId}/accept`,
    );
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({
      error: expect.stringContaining("changed since"),
    });
  });

  it("reports a failed turn as an error event and leaves the history as it was", async () => {
    const api = await setup(
      { kind: "dev", root: "/repo", editableDirectories: ["docs"] },
      {
        broken: () => {
          throw new Error("provider down");
        },
      },
    );
    const id = await api.newConversation();
    const { events } = await api.ask(id, {
      text: "q",
      model: "scripted/broken",
    });
    expect(events).toEqual([{ type: "error", message: "provider down" }]);
    const stored = (await (
      await api.call("GET", `/conversations/${id}`)
    ).json()) as { messages: unknown[] };
    expect(stored.messages).toHaveLength(0);
  });
});
