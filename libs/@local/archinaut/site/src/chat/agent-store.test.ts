import { afterEach, describe, expect, it, vi } from "vitest";

import { readAgent, refreshAgent } from "./agent-store";

const respond = (body: string, init: ResponseInit) =>
  vi.fn(async () => new Response(body, init));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the agent probe", () => {
  it("finds no agent behind a static host's index page or 404", async () => {
    vi.stubGlobal(
      "fetch",
      respond("<!doctype html><title>Docs</title>", {
        status: 200,
        headers: { "content-type": "text/html" },
      }),
    );
    await refreshAgent();
    expect(readAgent()).toEqual({ status: "absent" });

    vi.stubGlobal("fetch", respond("Not found", { status: 404 }));
    await refreshAgent();
    expect(readAgent()).toEqual({ status: "absent" });
  });

  it("is ready once the settings and models answer, and keeps that on a failed refresh", async () => {
    const settings = {
      mode: "dev",
      model: "offline/search",
      effort: "medium",
      keys: {},
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        Response.json(url.endsWith("/settings") ? settings : []),
      ),
    );
    await refreshAgent();
    expect(readAgent()).toEqual({ status: "ready", settings, models: [] });

    vi.stubGlobal("fetch", respond("down", { status: 502 }));
    await refreshAgent();
    expect(readAgent().status).toBe("ready");
  });
});
