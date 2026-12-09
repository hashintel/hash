import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  normalizeContext,
  type Provider,
} from "@earendil-works/pi-ai";
import { expect, test } from "vitest";

import { browserExecutedToolNames, brunchTools } from "@hashintel/brunch-agent";

import { dependentToolNames, mixedToolNames } from "./proposal-rules.ts";
import {
  modelAdmissionScope,
  modelStreamIdleTimeoutDefaults,
  withBufferedToolAdmission,
} from "./provider-admission.ts";

const collect = async (stream: ReturnType<Provider["streamSimple"]>) => {
  for await (const _event of stream) {
    // Drain the stream.
  }
  return stream.result();
};

/** Admit one response of `calls` as the server does, with its rules. */
const admit = async (
  calls: readonly (readonly [
    name: string,
    input: Parameters<typeof fauxToolCall>[1],
  ])[],
) => {
  const faux = fauxProvider({
    provider: "anthropic",
    models: [{ id: "synthetic", reasoning: true }],
  });
  const provider = withBufferedToolAdmission(
    faux.provider,
    () => true,
    browserExecutedToolNames,
    {
      ...modelStreamIdleTimeoutDefaults,
      claimRetry: () => false,
      mixedToolNames,
      dependentToolNames,
    },
  );
  faux.setResponses([
    fauxAssistantMessage(
      calls.map(([name, input]) => fauxToolCall(name, input, { id: name })),
      { stopReason: "toolUse" },
    ),
  ]);
  const model = provider.getModels()[0]!;
  return modelAdmissionScope.run({ idleRetryAvailable: false }, () =>
    collect(provider.streamSimple(model, normalizeContext({ messages: [] }))),
  );
};

const netChangeWithReasons = {
  changes: [["addPlace", { id: "queue", name: "Queue" }]],
  reflections: [{ text: "Cars wait here.", netElements: [{ id: "$m0" }] }],
};

test("a ledger_compile beside a ledger_commit is refused before either runs", async () => {
  await expect(
    admit([
      [brunchTools.ledgerCommit, { entries: [] }],
      [brunchTools.ledgerCompile, {}],
    ]),
  ).rejects.toThrow(
    "Dependent proposal refused before admission: ledger_compile reads the result of ledger_commit.",
  );
});

// Records today's behaviour: the rules do not count a net_change that gives
// reasons as a Ledger write, so a ledger_compile beside one is admitted and
// renders the Ledger as it stood before the call's reasons were recorded.
test("a ledger_compile beside a net_change that gives reasons is admitted", async () => {
  const message = await admit([
    [brunchTools.netChange, netChangeWithReasons],
    [brunchTools.ledgerCompile, {}],
  ]);
  expect(message.stopReason).toBe("toolUse");
  expect(
    message.content.flatMap((part) =>
      part.type === "toolCall" ? [part.name] : [],
    ),
  ).toEqual([brunchTools.netChange, brunchTools.ledgerCompile]);
});
