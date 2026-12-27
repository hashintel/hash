import { beforeEach, expect, test, vi } from "vitest";

const mounted = vi.hoisted(() => ({
  finishes: [] as ((context: {
    append: (message: { tagName?: string; body: string }) => void;
  }) => Promise<void>)[],
  reported: [] as {
    stage: string;
    error: unknown;
    fields: unknown;
  }[],
}));
vi.mock("@flue/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@flue/runtime")>()),
  useAgentFinish: (callback: (typeof mounted.finishes)[number]) =>
    mounted.finishes.push(callback),
}));
vi.mock("../../server/runtime-diagnostics.ts", async (importOriginal) => {
  const original =
    await importOriginal<
      typeof import("../../server/runtime-diagnostics.ts")
    >();
  return {
    ...original,
    diagnostics: {
      ...original.diagnostics,
      report: (stage: string, error: unknown, fields: unknown) =>
        mounted.reported.push({ stage, error, fields }),
    },
  };
});

beforeEach(() => {
  mounted.finishes.length = 0;
  mounted.reported.length = 0;
});

test("a history that cannot be read is reported and ends the turn with nothing appended", async () => {
  const { useTurnEndCheck } = await import("./turn-end-check.ts");
  const failure = new Error("history unavailable");
  useTurnEndCheck({
    instanceId: "instance",
    history: () => Promise.reject(failure),
  });
  const [finish] = mounted.finishes;
  expect(finish).toBeDefined();
  const append = vi.fn<(message: { tagName?: string; body: string }) => void>();
  await expect(finish?.({ append })).resolves.toBeUndefined();
  expect(append).not.toHaveBeenCalled();
  expect(mounted.reported).toEqual([
    {
      stage: "ledger.turn-end-check",
      error: failure,
      fields: { instanceId: "instance" },
    },
  ]);
});
