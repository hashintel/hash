import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { writeFixtureBundle } from "../fixture";
import { offlineProviders } from "../model/providers/offline";
import { createModelRegistry } from "../model/registry";
import { createAgentHandler } from "./handler";
import { serveBuiltSite } from "./serve";

import type { Server } from "node:http";

const servers: Server[] = [];
afterAll(() => {
  for (const server of servers) {
    server.close();
  }
});

describe("archinaut serve", () => {
  it("serves the built pages and the agent from one port, streaming", async () => {
    const dist = await mkdtemp(join(tmpdir(), "archinaut-dist-"));
    await mkdir(join(dist, "architecture"), { recursive: true });
    await writeFile(join(dist, "index.html"), "<h1>home</h1>");
    await writeFile(join(dist, "architecture/core.html"), "<h1>core</h1>");
    await writeFile(join(dist, "404.html"), "<h1>missing</h1>");
    const server = await serveBuiltSite({
      directory: dist,
      port: 0,
      handler: createAgentHandler({
        mode: { kind: "published", allowedModels: ["offline/search"] },
        bundleRoot: await writeFixtureBundle(),
        registry: createModelRegistry([offlineProviders]),
        credentials: {},
      }),
    });
    servers.push(server);
    const address = server.address();
    const base = `http://localhost:${typeof address === "object" && address !== null ? address.port : 0}`;

    expect(await (await fetch(`${base}/`)).text()).toBe("<h1>home</h1>");
    expect(await (await fetch(`${base}/architecture/core`)).text()).toBe(
      "<h1>core</h1>",
    );
    const missing = await fetch(`${base}/nowhere`);
    expect([missing.status, await missing.text()]).toEqual([
      404,
      "<h1>missing</h1>",
    ]);
    expect((await fetch(`${base}/..%2f..%2fetc/passwd`)).status).toBe(404);

    const { id } = (await (
      await fetch(`${base}/api/agent/conversations`, { method: "POST" })
    ).json()) as { id: string };
    const turn = await fetch(`${base}/api/agent/conversations/${id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "host handle" }),
    });
    expect(turn.headers.get("content-type")).toBe("application/x-ndjson");
    const events = (await turn.text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { type: string });
    expect(events.map((event) => event.type)).toEqual([
      "tool-call",
      "tool-result",
      "text",
      "done",
    ]);
  });
});
