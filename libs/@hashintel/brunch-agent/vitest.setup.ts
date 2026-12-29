import { vi } from "vitest";

import { installMatchMediaIfMissing } from "./src/testing/match-media.ts";

import type { CheckWorker } from "./src/client/hosts/petrinaut/experiments/run-checked-experiment/check-in-worker.ts";

/**
 * Petrinaut's UI entry probes `matchMedia` while its modules load, which jsdom
 * does not implement; every test that renders Petrinaut AI's chat loads it.
 */
installMatchMediaIfMissing();

// The pre-run check's worker, in-process: Node has no `Worker`, and the
// in-editor tests stub `Worker` with Petrinaut's language server. The check
// itself stays real; `runCheckedExperiment` imports both from this module.
vi.mock(
  "./src/client/hosts/petrinaut/experiments/run-checked-experiment/check-in-worker.ts",
  async (importOriginal) => {
    const { InProcessCheckWorker } =
      await import("./src/testing/in-process-check-worker.ts");
    return {
      ...(await importOriginal<
        typeof import("./src/client/hosts/petrinaut/experiments/run-checked-experiment/check-in-worker.ts")
      >()),
      createCheckWorker: vi.fn<() => Promise<CheckWorker>>(
        async () => new InProcessCheckWorker(),
      ),
    };
  },
);
