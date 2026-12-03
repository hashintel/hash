import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, expect, test, vi } from "vitest";

const telemetry = vi.hoisted(() => ({
  flush: vi.fn<() => Promise<void>>(async () => undefined),
  shutdown: vi.fn<() => Promise<void>>(async () => undefined),
}));

vi.mock("./server/telemetry-bootstrap.ts", () => ({
  shutdownBrunchTelemetry: telemetry.shutdown,
}));
vi.mock("./server/telemetry.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./server/telemetry.ts")>()),
  flushBrunchTelemetry: telemetry.flush,
}));

afterEach(() => {
  vi.unstubAllEnvs();
});

test("closing the SQLite store sends recorded telemetry and leaves the exporters running", async () => {
  const directory = await mkdtemp(join(tmpdir(), "TEST-brunch-db-"));
  try {
    vi.stubEnv("BRUNCH_DB_KIND", "sqlite");
    vi.stubEnv("BRUNCH_DEV_DB_PATH", join(directory, "conversation.db"));
    const { default: adapter } = await import("./db.ts");
    await adapter.migrate?.();
    await adapter.connect();

    await adapter.close?.();

    expect(telemetry.flush).toHaveBeenCalledOnce();
    expect(telemetry.shutdown).not.toHaveBeenCalled();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
