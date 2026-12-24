/**
 * The app's Pi packages are one runtime: the `Models` the app builds with its
 * own `@earendil-works/pi-ai` drives a Pi Durable Harness, and both packages
 * load the same pi-ai module instance. pi-ai keeps process-wide registries in
 * module state (session resource cleanups among them), so a second copy of
 * the package would accept the same calls yet leave one side's registrations
 * invisible to the other.
 */
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import {
  fauxAssistantMessage,
  fauxProvider,
} from "@earendil-works/pi-ai/providers/faux";
import { registerSessionResourceCleanup } from "@earendil-works/pi-ai/session-resources";
import {
  createRegistry,
  Harness,
  MemoryStorage,
} from "@earendil-works/pi-durable";
import { expect, test } from "vitest";

test("a Harness runs a turn on the app's built-in models and cleans up through the app's pi-ai", async () => {
  const context = BACKGROUND_CONTEXT;
  const faux = fauxProvider();
  faux.setResponses([fauxAssistantMessage("Hello from the faux model.")]);
  const models = builtinModels();
  models.setProvider(faux.provider);

  const cleanedSessions: (string | undefined)[] = [];
  const unregister = registerSessionResourceCleanup((sessionId) => {
    cleanedSessions.push(sessionId);
  });

  try {
    const harness = await Harness.open(
      new MemoryStorage(),
      { models, registry: createRegistry() },
      context,
    );
    const root = await harness.root(context, {
      agent: {
        model: { provider: faux.provider.id, modelId: faux.getModel().id },
      },
    });
    const submission = await root.submit(
      { type: "input", content: "Hello?" },
      context,
    );
    const settled = await submission.wait(context);
    expect(settled).toMatchObject({ status: "done", type: "input" });
    expect(faux.state.callCount).toBe(1);

    await harness.close(context);
  } finally {
    unregister();
  }

  // Pi Durable releases each provider session it used on close, through the
  // registry of the pi-ai instance it loads; the app registered its cleanup in
  // its own. One instance means the cleanup sees the session.
  expect(cleanedSessions).toEqual([expect.any(String)]);
});
