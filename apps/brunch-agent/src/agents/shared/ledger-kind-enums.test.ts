// Live probes need BRUNCH_LIVE_MODEL_TESTS=1 and the chat model's API key.
import { readdirSync, readFileSync } from "node:fs";

import { createModels, type Context } from "@earendil-works/pi-ai";
import { anthropicProvider } from "@earendil-works/pi-ai/providers/anthropic";
import { type FlueLogger, type ToolStep } from "@flue/runtime";
import { toJsonSchema } from "@valibot/to-json-schema";
import * as v from "valibot";
import { describe, expect, test, vi } from "vitest";

import {
  brunchTools,
  commitToolDescription,
  foldCommits,
  type LedgerAppend,
  type LedgerHistory,
  type LedgerHistoryMessage,
  type LedgerState,
  prepareAppend,
  type ProjectedClaim,
  projectLedger,
  renderLedgerMarkdown,
  claimSchema,
  droppedAddressKinds,
  entitySchema,
  entityKindSchema,
  ledgerAppendSchema,
  ledgerAppendSchemaWith,
  originSchema,
  originSchemaWith,
  reflectionSchema,
  statusSchema,
  traceLedger,
} from "@hashintel/brunch-agent";

import { openaiProviderWithAddedModels } from "../../server/openai-provider.ts";
import {
  selectChatModelSpecifier,
  selectChatThinking,
} from "../../shared/chat-model.ts";
import {
  createLedgerCommitTool,
  createLedgerCompileTool,
  createLedgerTools,
  droppedKindsNote,
  ledgerCommitInputSchemaWith,
} from "./ledger-tools.ts";

type Batch = LedgerAppend["entries"];

/** Parses plain entry literals into the branded batch the schemas produce. */
const toBatch = (entries: unknown): Batch =>
  v.parse(ledgerAppendSchema, { entries }).entries;

interface MutableToolPart {
  type: "dynamic-tool";
  toolName: string;
  toolCallId: string;
  state: string;
  input?: unknown;
  output?: unknown;
}

const commitPart = (toolCallId: string, entries: Batch): MutableToolPart => ({
  type: "dynamic-tool",
  toolName: brunchTools.ledgerCommit,
  toolCallId,
  state: "input-available",
  input: { entries },
});

/**
 * A history where each batch sits in its own turn as a settled `ledger_commit`
 * whose recorded output is exactly what `prepareAppend` issued, so the fold
 * discipline itself is what the assertions exercise.
 */
const settledHistory = (batches: readonly Batch[]): LedgerHistory => {
  const messages: LedgerHistoryMessage[] = [];
  batches.forEach((entries, index) => {
    const toolCallId = `commit-${index + 1}`;
    const part = commitPart(toolCallId, entries);
    messages.push(
      { id: `turn-${index + 1}`, role: "user", parts: [] },
      { id: `response-${index + 1}`, role: "assistant", parts: [part] },
    );
    part.output = prepareAppend({ history: { messages }, toolCallId, entries });
    part.state = "output-available";
  });
  return { messages };
};

const log = () => ({
  info: vi.fn<FlueLogger["info"]>(),
  warn: vi.fn<FlueLogger["warn"]>(),
  error: vi.fn<FlueLogger["error"]>(),
});

/** Validates a call's arguments as Flue does before the tool runs, with the input's own validator. */
const validated = async <Output>(
  input: { readonly "~standard": v.StandardProps<unknown, Output> },
  value: unknown,
): Promise<Output> => {
  const result = await input["~standard"].validate(value);
  if (result.issues) throw new Error(JSON.stringify(result.issues));
  return result.value;
};

/** A pass-through durable-step surface; nothing is recorded in tests. */
const step: ToolStep = {
  do: async (_name, fn) => await fn(),
};

/**
 * Runs the real commit tool as the next call after the settled batches, with
 * `entries` as the model wrote them: history records them unread, and the
 * tool runs on what its input makes of them.
 */
const runCommit = async (prior: readonly Batch[], entries: unknown) => {
  const settled = settledHistory(prior);
  const toolCallId = `commit-${prior.length + 1}`;
  const history: LedgerHistory = {
    messages: [
      ...settled.messages,
      { id: `turn-${prior.length + 1}`, role: "user", parts: [] },
      {
        id: `response-${prior.length + 1}`,
        role: "assistant",
        parts: [{ ...commitPart(toolCallId, []), input: { entries } }],
      },
    ],
  };
  const tool = createLedgerCommitTool(async () => history);
  const result = await tool.run({
    data: await validated(tool.input, { entries }),
    toolCallId,
    log: log(),
    step,
  });
  return v.parse(tool.output, result.output);
};

test("one mixed append batch yields queue-aligned IDs and resolved references", async () => {
  const batch = toBatch([
    [
      "entity/create",
      {
        name: "Dryer",
        kind: "resource",
        origin: "stated",
        status: "confirmed",
      },
    ],
    [
      "claim/create",
      {
        text: "There is one dryer, held by each batch while drying.",
        entities: ["$0"],
        origin: "stated",
        status: "confirmed",
      },
    ],
    [
      "reflection/create",
      {
        text: "Represented dryer capacity as one available token; batches do not yet hold or release it.",
        claims: ["$1"],
      },
    ],
    [
      "reflection/create",
      {
        text: "The place represents available dryer capacity.",
        netElements: [{ id: "p-dryer" }],
        entities: ["$0"],
        claims: ["$1"],
      },
    ],
  ]);
  const receipt = await runCommit([], batch);
  expect(receipt).toEqual({
    status: "recorded",
    commitId: "commit-1",
    revision: 1,
    ids: ["e1", "c1", "r1", "r2"],
    exchanges: 1,
    openQuestions: 0,
  });
  const { state, revision } = foldCommits(settledHistory([batch]));
  expect(revision).toBe(1);
  expect(state.turns.map(({ id }) => id)).toEqual(["turn-1"]);
  expect(state.entities).toEqual([
    {
      address: "e1",
      name: "Dryer",
      kind: "resource",
      origin: "stated",
      status: "confirmed",
      turn: "turn-1",
    },
  ]);
  expect(
    state.claims.map(({ address, entities }) => ({ address, entities })),
  ).toEqual([{ address: "c1", entities: ["e1"] }]);
  expect(
    state.reflections.map(({ address, claims, entities }) => ({
      address,
      claims,
      entities,
    })),
  ).toEqual([
    { address: "r1", claims: ["c1"], entities: undefined },
    { address: "r2", claims: ["c1"], entities: ["e1"] },
  ]);
});

test("entity routes split creation from an update of an addressed entity", async () => {
  const update = {
    name: "Staffing horizon",
    kind: "horizon",
    origin: "stated",
    status: "confirmed",
  } as const;
  const creations = toBatch([
    [
      "entity/create",
      {
        name: "staffing-horizon",
        kind: "horizon",
        origin: "assumed",
        status: "tentative",
      },
    ],
    [
      "entity/create",
      {
        name: "investment-horizon",
        kind: "horizon",
        origin: "stated",
        status: "confirmed",
      },
    ],
  ]);
  const updateBatch = toBatch([["entity/update/e1", update]]);
  const receipt = await runCommit([creations], updateBatch);
  expect(receipt).toEqual({
    status: "recorded",
    commitId: "commit-2",
    revision: 2,
    ids: ["e1"],
    exchanges: 2,
    openQuestions: 0,
  });
  const { state } = foldCommits(settledHistory([creations, updateBatch]));
  expect(
    state.entities.map(({ address, name, origin }) => ({
      address,
      name,
      origin,
    })),
  ).toEqual([
    { address: "e1", name: "Staffing horizon", origin: "stated" },
    { address: "e2", name: "investment-horizon", origin: "stated" },
  ]);
  expect(v.safeParse(entitySchema, { ...update, id: "e1" }).success).toBe(
    false,
  );
  for (const route of ["entity/update", "entity/update/c1", "entity/update/$0"])
    expect(
      v.safeParse(ledgerAppendSchema, { entries: [[route, update]] }).success,
    ).toBe(false);
});

test("an update changes only the fields it gives", () => {
  const dryer = {
    name: "Dryer",
    kind: "resource",
    origin: "inferred",
    status: "tentative",
  };
  const after = (...updates: unknown[]) => {
    const batches = [
      toBatch([["entity/create", dryer]]),
      toBatch(updates.map((payload) => ["entity/update/e1", payload])),
    ];
    const { state, rejected } = foldCommits(settledHistory(batches));
    expect(rejected).toEqual([]);
    return state.entities;
  };
  const kept = { address: "e1", ...dryer, turn: "turn-1" };
  for (const change of [
    { name: "Dryer 2" },
    { kind: "device" },
    { origin: "stated" },
    { origin: "assumed", status: "open" },
    { status: "confirmed" },
    { external: true },
  ])
    expect(after(change)).toEqual([{ ...kept, ...change }]);
  expect(after({ name: "Dryer 2", kind: "thing" }, { kind: "device" })).toEqual(
    [{ ...kept, name: "Dryer 2", kind: "device" }],
  );
  expect(after({ external: true }, { name: "Dryer 2" })).toEqual([
    { ...kept, name: "Dryer 2", external: true },
  ]);
  const [cleared] = after({ external: true }, { external: false });
  expect(cleared).toEqual(kept);
  expect(cleared).not.toHaveProperty("external");
});

test("updates and references to absent records are refused as unknown addresses", async () => {
  const entity = {
    name: "Dryer",
    kind: "resource",
    origin: "stated",
    status: "confirmed",
  } as const;
  const updateUnknown = await runCommit(
    [],
    toBatch([["entity/update/e9", entity]]),
  );
  expect(updateUnknown).toEqual({
    status: "refused",
    applied: false,
    code: "unknown-address",
    message: "Unknown entity e9; entity/update addresses an existing record.",
    revision: 0,
  });
  const referenceUnknown = await runCommit(
    [],
    toBatch([
      [
        "reflection/create",
        {
          text: "Used a 20-minute mean drying time for the stated drying duration.",
          claims: ["c99"],
        },
      ],
    ]),
  );
  expect(referenceUnknown).toMatchObject({
    status: "refused",
    code: "unknown-address",
    message: "Unknown claim c99.",
  });
});

test("committed records accept references from later turns", async () => {
  const prior = toBatch([
    [
      "entity/create",
      {
        name: "Dryer",
        kind: "resource",
        origin: "stated",
        status: "confirmed",
      },
    ],
    [
      "claim/create",
      {
        text: "Drying always takes 20 minutes.",
        entities: ["$0"],
        origin: "stated",
        status: "confirmed",
      },
    ],
  ]);
  const receipt = await runCommit(
    [prior],
    toBatch([
      [
        "reflection/create",
        {
          text: "Approximated the fixed drying duration with a 20-minute mean.",
          claims: ["c1"],
          entities: ["e1"],
        },
      ],
    ]),
  );
  expect(receipt).toEqual({
    status: "recorded",
    commitId: "commit-2",
    revision: 2,
    ids: ["r1"],
    exchanges: 2,
    openQuestions: 0,
  });
  const empty = await runCommit([prior], []);
  expect(empty).toEqual({
    status: "recorded",
    commitId: "commit-2",
    revision: 2,
    ids: [],
    exchanges: 2,
    openQuestions: 0,
  });
});

test("a commit after an unsettled sibling in the same response is refused", () => {
  const entries = toBatch([
    [
      "entity/create",
      {
        name: "Dryer",
        kind: "resource",
        origin: "stated",
        status: "confirmed",
      },
    ],
  ]);
  const history: LedgerHistory = {
    messages: [
      { id: "turn-1", role: "user", parts: [] },
      {
        id: "response-1",
        role: "assistant",
        parts: [
          commitPart("commit-1", entries),
          commitPart("commit-2", entries),
        ],
      },
    ],
  };
  expect(prepareAppend({ history, toolCallId: "commit-2", entries })).toEqual({
    status: "refused",
    applied: false,
    code: "concurrent-commit",
    message:
      "An earlier ledger_commit in this response has not settled; wait for its result.",
    revision: 0,
  });
});

test("the fold rejects a commit whose recorded receipt disagrees with its input", () => {
  const batch = toBatch([
    [
      "entity/create",
      {
        name: "Dryer",
        kind: "resource",
        origin: "stated",
        status: "confirmed",
      },
    ],
  ]);
  const history = settledHistory([batch]);
  const intact = foldCommits(history);
  expect(intact.revision).toBe(1);
  const assistant = history.messages[1];
  const part = assistant?.parts[0] as MutableToolPart | undefined;
  if (part === undefined) throw new Error("Missing fabricated commit part");
  part.output = { ...(part.output as object), ids: ["e9"] };
  const tampered = foldCommits(history);
  expect(tampered.revision).toBe(0);
  expect(tampered.state.entities).toEqual([]);
});

test("a rejected commit keeps its IDs reserved and does not derail later commits", () => {
  const resource = (name: string) =>
    toBatch([
      [
        "entity/create",
        { name, kind: "resource", origin: "stated", status: "confirmed" },
      ],
    ]);
  const rejectSecond = (
    label: string,
    reject: (part: MutableToolPart) => Partial<MutableToolPart>,
  ) => {
    const history = settledHistory([
      resource("Dryer"),
      resource("Oven"),
      resource("Fridge"),
    ]);
    const second = history.messages[3]?.parts[0] as MutableToolPart | undefined;
    if (second === undefined) throw new Error("Missing second commit part");
    Object.assign(second, reject(second));
    const folded = foldCommits(history);
    expect(
      {
        commits: folded.commits.map(({ commitId }) => commitId),
        rejected: folded.rejected,
        revision: folded.revision,
        entities: folded.state.entities.map(
          ({ address, name }) => `${address} ${name}`,
        ),
      },
      label,
    ).toEqual({
      commits: ["commit-1", "commit-3"],
      rejected: ["commit-2"],
      revision: 2,
      entities: ["e1 Dryer", "e3 Fridge"],
    });
    const entries = resource("Mixer");
    const next: LedgerHistory = {
      messages: [
        ...history.messages,
        { id: "turn-4", role: "user", parts: [] },
        {
          id: "response-4",
          role: "assistant",
          parts: [commitPart("commit-4", entries)],
        },
      ],
    };
    expect(
      prepareAppend({ history: next, toolCallId: "commit-4", entries }),
      label,
    ).toMatchObject({ status: "recorded", revision: 3, ids: ["e4"] });
  };
  // A receipt that no longer matches its input: the input's derivation holds.
  rejectSecond("tampered receipt", (part) => ({
    output: { ...(part.output as object), ids: ["e9"] },
  }));
  // An input that today's schema no longer accepts: the receipt's IDs hold.
  rejectSecond("input no longer valid", () => ({
    input: {
      entries: [
        [
          "entity/create",
          {
            name: "Oven",
            kind: "retired-kind",
            origin: "stated",
            status: "confirmed",
          },
        ],
      ],
    },
  }));
});

test("a commit whose own call is missing from history throws", () => {
  const entries = toBatch([
    [
      "entity/create",
      {
        name: "Dryer",
        kind: "resource",
        origin: "stated",
        status: "confirmed",
      },
    ],
  ]);
  const history: LedgerHistory = {
    messages: [
      { id: "turn-1", role: "user", parts: [] },
      {
        id: "response-1",
        role: "assistant",
        parts: [commitPart("commit-1", entries)],
      },
    ],
  };
  expect(() =>
    prepareAppend({ history, toolCallId: "commit-2", entries }),
  ).toThrow("Conversation history does not contain ledger_commit commit-2.");
});

test("a claim that only renders under an entity is refused without one", async () => {
  const claim = (status: string) =>
    toBatch([
      [
        "claim/create",
        { text: "Drying is slow.", entities: [], origin: "stated", status },
      ],
    ]);
  const commitWith = async (status: string) => ({
    status,
    receipt: await runCommit([], claim(status)),
  });
  const refused = await Promise.all(
    ["confirmed", "tentative", "out-of-scope"].map(commitWith),
  );
  for (const { status, receipt } of refused)
    expect(receipt, status).toEqual({
      status: "refused",
      applied: false,
      code: "claim-without-entity",
      message: `Claim $0 is ${status} but names no entity; only an open claim may name none. Reference the entities it is about, or record an unresolved gap as an open claim.`,
      revision: 0,
    });
  expect((await commitWith("open")).receipt).toMatchObject({
    status: "recorded",
    ids: ["c1"],
  });
});

test("only a recorded commit that sets endTurn in a turn that has replied ends the turn", async () => {
  const terminates = async (
    entries: unknown,
    endTurn?: boolean,
    reply = "Noted.",
    refusedFirst = false,
  ) => {
    const batch = toBatch(entries);
    const refused = { ...commitPart("commit-0", batch), state: "output-error" };
    const history: LedgerHistory = {
      messages: [
        { id: "turn-1", role: "user", parts: [] },
        {
          id: "response-1",
          role: "assistant",
          // One message per turn: a repair follows its refused call.
          parts: refusedFirst
            ? [
                { type: "text", text: reply },
                refused,
                commitPart("commit-1", batch),
              ]
            : [{ type: "text", text: reply }, commitPart("commit-1", batch)],
        },
      ],
    };
    const tool = createLedgerCommitTool(async () => history);
    const result = await tool.run({
      data: await validated(tool.input, {
        entries: batch,
        ...(endTurn === undefined ? {} : { endTurn }),
      }),
      toolCallId: "commit-1",
      log: log(),
      step,
    });
    return result.terminate;
  };
  const entity = [
    [
      "entity/create",
      {
        name: "Dryer",
        kind: "resource",
        origin: "stated",
        status: "confirmed",
      },
    ],
  ];
  const unanchored = [
    [
      "claim/create",
      {
        text: "Drying is slow.",
        entities: [],
        origin: "stated",
        status: "confirmed",
      },
    ],
  ];
  expect(await terminates(entity, true)).toBe(true);
  expect(await terminates(entity)).toBe(false);
  expect(await terminates(entity, false)).toBe(false);
  expect(await terminates(unanchored, true)).toBe(false);
  expect(await terminates(entity, true, "")).toBe(false);
  expect(await terminates(entity, true, " \n")).toBe(false);
  expect(await terminates(entity, true, "Noted.", true)).toBe(true);
  expect(await terminates(entity, true, "", true)).toBe(false);
});

test("an entity update keeps the turn the entity was created in", () => {
  const { state } = foldCommits(
    settledHistory([
      toBatch([
        [
          "entity/create",
          {
            name: "dryer",
            kind: "resource",
            origin: "assumed",
            status: "tentative",
          },
        ],
      ]),
      toBatch([
        [
          "entity/update/e1",
          {
            name: "Dryer",
            kind: "resource",
            origin: "stated",
            status: "confirmed",
          },
        ],
      ]),
    ]),
  );
  expect(state.entities).toEqual([
    {
      address: "e1",
      name: "Dryer",
      kind: "resource",
      origin: "stated",
      status: "confirmed",
      turn: "turn-1",
    },
  ]);
});

test("ledger_compile renders the committed state as the Markdown map", async () => {
  const history = settledHistory([
    toBatch([
      [
        "entity/create",
        {
          name: "Dryer",
          kind: "resource",
          origin: "stated",
          status: "confirmed",
        },
      ],
    ]),
  ]);
  const tool = createLedgerCompileTool(async () => history);
  const result = await tool.run({
    data: v.parse(tool.input, {}),
    toolCallId: "compile-1",
    log: log(),
  });
  const output = v.parse(tool.output, result.output);
  expect(output.revision).toBe(1);
  expect(output.rejected).toEqual([]);
  expect(output.map).toContain("# Ledger");
  expect(output.map).toContain("Dryer");
  expect(output.map).toContain("`e1`");
});

test("ledger_compile names recorded commits the fold rejects", async () => {
  const resource = (name: string) =>
    toBatch([
      [
        "entity/create",
        { name, kind: "resource", origin: "stated", status: "confirmed" },
      ],
    ]);
  const history = settledHistory([
    resource("Dryer"),
    resource("Oven"),
    toBatch([
      [
        "claim/create",
        {
          text: "The oven runs hot.",
          entities: ["e2"],
          origin: "stated",
          status: "confirmed",
        },
      ],
    ]),
    resource("Fridge"),
  ]);
  const second = history.messages[3]?.parts[0] as MutableToolPart | undefined;
  if (second === undefined) throw new Error("Missing second commit part");
  second.output = { ...(second.output as object), ids: ["e9"] };
  const tool = createLedgerCompileTool(async () => history);
  const result = await tool.run({
    data: v.parse(tool.input, {}),
    toolCallId: "compile-1",
    log: log(),
  });
  const output = v.parse(tool.output, result.output);
  expect(output.rejected).toEqual(["commit-2", "commit-3"]);
  expect(output.revision).toBe(2);
  expect(output.map).toContain("Dryer");
  expect(output.map).toContain("Fridge");
  expect(output.map).not.toContain("Oven");
  expect(output.map).not.toContain("The oven runs hot.");
});

test("claims retain prior assertions when a later claim supersedes them", () => {
  const claims = [
    {
      text: "The staffing horizon is 13 weeks.",
      entities: ["e1"],
      origin: "stated",
      status: "confirmed",
    },
    {
      text: "Use 26 weeks for the staffing horizon instead.",
      entities: ["e1"],
      origin: "stated",
      status: "confirmed",
      supersedes: ["$0"],
    },
  ];
  const batch = {
    entries: claims.map((claim) => ["claim/create", claim]),
  };
  expect(v.parse(ledgerAppendSchema, batch)).toEqual(batch);
});

test("a claim's source does not imply the person's agreement", () => {
  const claim = {
    text: "The shared rota lists six nurses per shift.",
    entities: ["e2"],
    origin: "evidenced",
    status: "tentative",
  };
  expect(v.parse(claimSchema, claim)).toEqual(claim);
});

test("only an entry stated without a status defaults to confirmed", () => {
  const claim = {
    text: "Press 2 idles when its hopper is empty.",
    entities: ["e2"],
  };
  expect(v.parse(claimSchema, claim)).toEqual({
    ...claim,
    origin: "stated",
    status: "confirmed",
  });
  expect(v.parse(claimSchema, { ...claim, status: "tentative" })).toEqual({
    ...claim,
    origin: "stated",
    status: "tentative",
  });
  const inferred = v.safeParse(claimSchema, { ...claim, origin: "inferred" });
  expect(inferred.success).toBe(false);
  expect(inferred.issues?.[0]?.message).toMatch(/origin is inferred/);
  expect(
    v.parse(entitySchema, { name: "Press 2", kind: "resource" }),
  ).toMatchObject({ origin: "stated", status: "confirmed" });
  expect(
    v.safeParse(entitySchema, {
      name: "Press 2",
      kind: "resource",
      origin: "assumed",
    }).success,
  ).toBe(false);
});

test("claim and reflection requests exclude system-owned metadata", () => {
  const claim = {
    text: "Drying always takes 20 minutes.",
    entities: ["e23"],
    origin: "stated",
    status: "confirmed",
  };
  const reflection = {
    text: "Approximated the fixed drying duration with a 20-minute mean; variability absent from the account is introduced.",
    claims: ["c45"],
  };
  expect(v.parse(claimSchema, claim)).toEqual(claim);
  expect(v.parse(reflectionSchema, reflection)).toEqual(reflection);
  expect(
    v.safeParse(claimSchema, { ...claim, id: "c46", turn: 2 }).success,
  ).toBe(false);
  expect(
    v.safeParse(reflectionSchema, {
      ...reflection,
      revision: "revision-2",
      turn: 2,
    }).success,
  ).toBe(false);
  expect(v.safeParse(reflectionSchema, { text: reflection.text }).success).toBe(
    false,
  );
  expect(
    v.safeParse(claimSchema, { ...claim, entities: ["c45"] }).success,
  ).toBe(false);
});

test("local references check target kind, bounds and supersession order", () => {
  const entity = {
    name: "Dryer",
    kind: "resource",
    origin: "stated",
    status: "confirmed",
  };
  const claim = {
    text: "One dryer is available.",
    entities: ["$0"],
    origin: "stated",
    status: "confirmed",
  };
  expect(
    v.safeParse(ledgerAppendSchema, {
      entries: [
        ["entity/create", entity],
        ["claim/create", { ...claim, entities: ["$1"] }],
      ],
    }).success,
  ).toBe(false);
  expect(
    v.safeParse(ledgerAppendSchema, {
      entries: [["claim/create", { ...claim, entities: ["$9"] }]],
    }).success,
  ).toBe(false);
  expect(
    v.safeParse(ledgerAppendSchema, {
      entries: [
        ["entity/create", entity],
        ["claim/create", { ...claim, supersedes: ["$1"] }],
      ],
    }).success,
  ).toBe(false);
  const forwardReference = {
    entries: [
      ["claim/create", { ...claim, entities: ["$1"] }],
      ["entity/create", entity],
    ],
  };
  expect(v.parse(ledgerAppendSchema, forwardReference)).toEqual(
    forwardReference,
  );
  const updateTarget = {
    entries: [
      ["entity/update/e45", entity],
      ["claim/create", claim],
    ],
  };
  expect(v.parse(ledgerAppendSchema, updateTarget)).toEqual(updateTarget);
});

test("a misdirected local reference names the entry, field and target", () => {
  const entity = {
    name: "Booster PLC",
    kind: "device",
    origin: "stated",
    status: "confirmed",
  };
  const claim = {
    text: "The PLC acts on the last reading it received.",
    entities: ["$0"],
    origin: "stated",
    status: "confirmed",
  };
  // Run p7ZTaN: `$2` meant the third entity but named the claim between them.
  const issue = v.safeParse(ledgerAppendSchema, {
    entries: [
      ["entity/create", entity],
      ["entity/create", { ...entity, name: "Level reading", kind: "signal" }],
      ["claim/create", claim],
      ["entity/create", { ...entity, name: "Radio failure", kind: "event" }],
      ["claim/create", { ...claim, entities: ["$2", "$3"] }],
    ],
  }).issues?.[0]?.message;
  expect(issue).toBe(
    "entries[4] (claim/create) entities references $2, which is entries[2] (claim/create); expected an entity. $index counts every entry in this queue, whatever its route.",
  );
  expect(
    v.safeParse(ledgerAppendSchema, {
      entries: [["claim/create", { ...claim, entities: ["$9"] }]],
    }).issues?.[0]?.message,
  ).toBe(
    "entries[0] (claim/create) entities references $9, but the queue has 1 entries ($0 to $0); expected an entity.",
  );
});

test("the receipt counts open questions after the commit", async () => {
  const receipt = await runCommit(
    [],
    toBatch([
      [
        "entity/create",
        {
          name: "Starting level",
          kind: "thing",
          origin: "stated",
          status: "confirmed",
        },
      ],
      [
        "claim/create",
        {
          text: "The level a summer night starts at is unknown.",
          entities: ["$0"],
          origin: "stated",
          status: "open",
        },
      ],
      [
        "claim/create",
        {
          text: "The operator saw the 2 July level peak at 4.1 m.",
          entities: ["$0"],
        },
      ],
      [
        "claim/create",
        {
          text: "The trend shows the 2 July level peaking at 3.8 m.",
          entities: ["$0"],
          origin: "evidenced",
          status: "tentative",
          contradicts: ["$2"],
        },
      ],
    ]),
  );
  expect(receipt).toMatchObject({ exchanges: 1, openQuestions: 2 });
});

test("the receipt notes an agent claim superseding the account", async () => {
  // Run p7ZTaN: a claim describing the draft superseded Gwen's stated range.
  const account = toBatch([
    [
      "entity/create",
      {
        name: "Night demand",
        kind: "thing",
        origin: "stated",
        status: "confirmed",
      },
    ],
    [
      "claim/create",
      {
        text: "Summer night demand is 15 to 25 L/s.",
        entities: ["$0"],
        origin: "stated",
        status: "confirmed",
      },
    ],
  ]);
  const receipt = await runCommit(
    [account],
    toBatch([
      [
        "claim/create",
        {
          text: "The draft scenario uses 20 L/s overnight and 80 L/s from 06:30.",
          entities: ["e1"],
          origin: "inferred",
          status: "tentative",
          supersedes: ["c1"],
        },
      ],
    ]),
  );
  expect(receipt).toMatchObject({
    status: "recorded",
    notes: [
      "c2 (inferred) supersedes c1 (stated), so the account's claim is not on the current map. Supersede it only for a correction the USER made; if both hold, record them as separate claims, each with its selecting condition.",
    ],
  });
  const correction = await runCommit(
    [account],
    toBatch([
      [
        "claim/create",
        {
          text: "Summer night demand is 18 to 22 L/s.",
          entities: ["e1"],
          origin: "stated",
          status: "confirmed",
          supersedes: ["c1"],
        },
      ],
    ]),
  );
  expect(correction).not.toHaveProperty("notes");
});

test("a claim supersedes only an earlier claim, by literal ID as by $index", async () => {
  const account = toBatch([
    [
      "entity/create",
      {
        name: "Night demand",
        kind: "thing",
        origin: "stated",
        status: "confirmed",
      },
    ],
  ]);
  const claim = {
    text: "Summer night demand is 15 to 25 L/s.",
    entities: ["e1"],
    origin: "stated",
    status: "confirmed",
  } as const;
  const selfSuperseding = toBatch([
    ["claim/create", { ...claim, supersedes: ["c1"] }],
  ]);
  expect(await runCommit([account], selfSuperseding)).toEqual({
    status: "refused",
    applied: false,
    code: "unknown-address",
    message:
      "Claim c1 cannot name c1 in supersedes; supersedes names an earlier claim.",
    revision: 1,
  });
  const forward = toBatch([
    ["claim/create", { ...claim, supersedes: ["c2"] }],
    ["claim/create", claim],
  ]);
  expect(await runCommit([account], forward)).toMatchObject({
    status: "refused",
    message:
      "Claim c1 cannot name c2 in supersedes; supersedes names an earlier claim.",
  });
  const backward = toBatch([
    ["claim/create", claim],
    ["claim/create", { ...claim, supersedes: ["c1"] }],
  ]);
  expect(await runCommit([account], backward)).toMatchObject({
    status: "recorded",
    ids: ["c1", "c2"],
  });
});

test("an obligation stays owed until a reflection discharges it", async () => {
  const owing = toBatch([
    [
      "entity/create",
      {
        name: "The 2 July overflow",
        kind: "case",
        origin: "stated",
        status: "confirmed",
      },
    ],
    [
      "obligation/create",
      {
        text: "A run at the current settings reproduces the 2 July overflow.",
        entities: ["$0"],
      },
    ],
  ]);
  expect(await runCommit([], owing)).toEqual({
    status: "recorded",
    commitId: "commit-1",
    revision: 1,
    ids: ["e1", "o1"],
    exchanges: 1,
    openQuestions: 0,
    owed: [
      {
        id: "o1",
        text: "A run at the current settings reproduces the 2 July overflow.",
      },
    ],
  });
  expect(
    renderLedgerMarkdown(
      projectLedger(foldCommits(settledHistory([owing])).state),
    ),
  ).toContain(
    "## Checks still owed\n\n- A run at the current settings reproduces the 2 July overflow. \u2014 The 2 July overflow `o1`",
  );

  expect(
    await runCommit(
      [owing],
      toBatch([
        [
          "reflection/create",
          { text: "Discharged without a run.", discharges: ["o9"] },
        ],
      ]),
    ),
  ).toMatchObject({ status: "refused", message: "Unknown obligation o9." });

  const discharging = toBatch([
    [
      "reflection/create",
      {
        text: "The current-settings run overflowed at 04:46, as on 2 July.",
        entities: ["e1"],
        discharges: ["o1"],
      },
    ],
  ]);
  const receipt = await runCommit([owing], discharging);
  expect(receipt).toEqual({
    status: "recorded",
    commitId: "commit-2",
    revision: 2,
    ids: ["r1"],
    exchanges: 2,
    openQuestions: 0,
  });
  expect(
    renderLedgerMarkdown(
      projectLedger(foldCommits(settledHistory([owing, discharging])).state),
    ),
  ).not.toContain("Checks still owed");
});

test("a restriction's operator, window and unknown timing reach the map in its claims", async () => {
  // The FE-1844 contract's examples, from the pharma and data-centre cases.
  const restrictions = toBatch([
    ["entity/create", { name: "Usable setpoint range", kind: "constraint" }],
    [
      "claim/create",
      {
        text: "Supply-air setpoint stays between 21.5 and 24 °C.",
        entities: ["$0"],
      },
    ],
    ["entity/create", { name: "2–8 °C labelled range", kind: "constraint" }],
    [
      "claim/create",
      {
        text: "Every logger reading stays between 2 and 8 °C throughout the shipment.",
        entities: ["$2"],
      },
    ],
    ["entity/create", { name: "54-hour SLA", kind: "constraint" }],
    [
      "claim/create",
      {
        text: "Proof of delivery is accepted within 54 hours of signed pickup.",
        entities: ["$4"],
      },
    ],
    ["entity/create", { name: "Quarantine hold", kind: "constraint" }],
    [
      "claim/create",
      {
        text: "A quarantined shipment stays quarantined until QA decides; QA need not decide within the run.",
        entities: ["$6"],
      },
    ],
    ["entity/create", { name: "30 °C inlet limit", kind: "constraint" }],
    [
      "claim/create",
      { text: "Rack inlet stays at or below 30 °C.", entities: ["$8"] },
    ],
    [
      "claim/create",
      {
        text: "When the 30 °C limit must hold: unasked, whether any reading above it counts or only a sustained one.",
        entities: ["$8"],
        origin: "inferred",
        status: "open",
      },
    ],
    ["entity/create", { name: "Generator load shed", kind: "constraint" }],
    [
      "claim/create",
      {
        text: "Within 5 minutes of each utility loss, IT load falls below 9.5 MW.",
        entities: ["$11"],
      },
    ],
  ]);
  expect(await runCommit([], restrictions)).toMatchObject({
    status: "recorded",
    openQuestions: 1,
  });
  const map = renderLedgerMarkdown(
    projectLedger(foldCommits(settledHistory([restrictions])).state),
  );
  const section = (heading: string) =>
    map.split(`### ${heading}`)[1]?.split(/\n#{2,3} /)[0] ?? "";
  const limits = section("Limits");
  expect(limits).toContain(
    "Supply-air setpoint stays between 21.5 and 24 °C. \u2014 stated \u00b7 confirmed `c1`",
  );
  for (const text of [
    "Proof of delivery is accepted within 54 hours of signed pickup.",
    "Every logger reading stays between 2 and 8 °C throughout the shipment.",
    "A quarantined shipment stays quarantined until QA decides; QA need not decide within the run.",
    "Within 5 minutes of each utility loss, IT load falls below 9.5 MW.",
  ])
    expect(limits).toContain(text);
  expect(limits).not.toContain("When the 30 °C limit must hold");
  expect(map.split("## Open questions")[1]).toContain(
    "When the 30 °C limit must hold: unasked",
  );
});

/** What Flue sends as a tool's parameters (`toolInputToJsonSchema`). */
const flueParameters = (schema: v.GenericSchema) => {
  const { $schema: _schema, ...parameters } = toJsonSchema(schema, {
    errorMode: "ignore",
  });
  return parameters;
};

type DescribedEnums =
  | typeof entityKindSchema
  | typeof originSchema
  | typeof statusSchema;

const literalsOf = (schema: DescribedEnums) =>
  schema.options.map((option) => ({
    literal: option.literal,
    description: v.getDescription(option),
  }));

test("each entity kind's description gives an example and does not open with a stage name", () => {
  for (const { literal, description } of literalsOf(entityKindSchema)) {
    expect(description, literal).toMatch(/^[^.]+, e\.g\. '/);
    expect(description, literal).not.toMatch(
      /^(framing|scope|input|system|output|case)\s*[:—-]/i,
    );
  }
});

test("the mapping guide lists every kind under the stage the map groups it by", () => {
  const guide = readFileSync(
    new URL(
      "../../../../../libs/@hashintel/brunch-agent/src/server/guidance/hash/skills/modelling/references/mapping.md",
      import.meta.url,
    ),
    "utf8",
  );
  const listed = [...guide.matchAll(/^\| (\w+) +\| `(\w+)` +\|/gm)].map(
    ([, stage, kind]) => `${stage}: ${kind}`,
  );
  const oneOfEach = toBatch(
    entityKindSchema.options.map(({ literal }) => [
      "entity/create",
      { name: literal, kind: literal },
    ]),
  );
  const stageOf: Record<string, string> = {
    Framing: "framing",
    Scope: "scope",
    Inputs: "input",
    "The system": "system",
    Outputs: "output",
    Cases: "case",
  };
  const grouped = projectLedger(
    foldCommits(settledHistory([oneOfEach])).state,
  ).sections.flatMap(({ title, kinds }) =>
    kinds.map(({ kind }) => `${stageOf[title]}: ${kind}`),
  );
  expect(grouped).toHaveLength(entityKindSchema.options.length);
  expect(listed.toSorted()).toEqual(grouped.toSorted());
});

const retiredKinds = [
  "threshold",
  "limit",
  "direction",
  "target",
  "optimum",
  "externality",
  "flow",
  "actor",
  "location",
];

test.each([
  [
    "HASH's and the shared",
    "../../../../../libs/@hashintel/brunch-agent/src/server/guidance/hash/",
  ],
  ["Petrinaut's", "../petrinaut/"],
])("%s guidance names no retired kind, status or rule", (_whose, directory) => {
  const root = new URL(directory, import.meta.url);
  const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter(
    (name) => name.endsWith(".md"),
  );
  expect(files).toContain("prompts/system.md");
  const retired = new RegExp(
    `\`(?:${retiredKinds.join("|")})s?\`|\\bconflicted\\b|nothing beyond the request|skill is listed`,
    "giu",
  );
  const found = files.flatMap((name) =>
    [...readFileSync(new URL(name, root), "utf8").matchAll(retired)].map(
      ([match]) => `${name}: ${match}`,
    ),
  );
  // The HASH reads take a field called `limit`.
  const readField = "skills/hash-graph/SKILL.md: `limit`";
  expect(found.filter((match) => match !== readField)).toEqual([]);
});

test("a restriction's kind asks when it must hold, and leaves unstated timing open", () => {
  const described = (kind: string) => {
    const option = entityKindSchema.options.find(
      ({ literal }) => literal === kind,
    );
    return option === undefined ? "" : (v.getDescription(option) ?? "");
  };
  expect(described("constraint")).toMatch(/when it has to hold/);
  expect(described("constraint")).toMatch(/an open claim says so/);
  expect(described("constraint")).toMatch(
    /a figure for the whole run, such as an average or a total, has no 'when'/,
  );
  for (const operator of [/throughout the run/, /within .+ of /, /until /])
    expect(described("constraint")).toMatch(operator);
  expect(described("horizon")).toMatch(/"always" or "never"/);
});

test("Flue's tool schema carries entity kind, origin and status descriptions", () => {
  const parameters = flueParameters(ledgerAppendSchema);
  const anyOf = (schema: DescribedEnums) => ({
    description: v.getDescription(schema),
    anyOf: literalsOf(schema).map(({ literal, description }) => ({
      const: literal,
      description,
    })),
  });
  expect(parameters).toMatchObject({
    properties: {
      entries: {
        type: "array",
        items: {
          anyOf: [
            {
              items: [
                { const: "entity/create" },
                {
                  properties: {
                    kind: anyOf(entityKindSchema),
                    origin: { ...anyOf(originSchema), default: "stated" },
                    status: anyOf(statusSchema),
                  },
                  required: ["name", "kind"],
                },
              ],
            },
            {
              items: [
                {
                  type: "string",
                  pattern: "^entity\\/update\\/e(?:0|[1-9]\\d*)$",
                },
                {
                  properties: {
                    kind: {
                      enum: entityKindSchema.options.map(
                        ({ literal }) => literal,
                      ),
                    },
                    external: { type: "boolean" },
                  },
                  required: [],
                },
              ],
            },
            {
              items: [
                { const: "claim/create" },
                {
                  properties: {
                    entities: {
                      type: "array",
                      items: {
                        anyOf: [
                          { pattern: "^e(?:0|[1-9]\\d*)$" },
                          { pattern: "^\\$(?:0|[1-9]\\d*)$" },
                        ],
                      },
                    },
                    origin: {
                      ...anyOf(originSchema),
                      description: expect.stringMatching(
                        /^Where the claim came from.*Omit for stated, unless/,
                      ) as string,
                    },
                    status: {
                      ...anyOf(statusSchema),
                      description: expect.stringMatching(
                        /^Whether the USER has agreed to this claim/,
                      ) as string,
                    },
                  },
                  required: ["text", "entities"],
                },
              ],
            },
            {
              items: [
                { const: "reflection/create" },
                {
                  properties: {
                    text: { type: "string" },
                    netElements: {
                      type: "array",
                      items: {
                        properties: { id: { type: "string" } },
                        required: ["id"],
                        additionalProperties: false,
                      },
                    },
                    claims: { type: "array" },
                    entities: { type: "array" },
                    discharges: {
                      type: "array",
                      items: {
                        anyOf: [
                          { pattern: "^o(?:0|[1-9]\\d*)$" },
                          { pattern: "^\\$(?:0|[1-9]\\d*)$" },
                        ],
                      },
                    },
                  },
                  required: ["text"],
                },
              ],
            },
            {
              items: [
                { const: "obligation/create" },
                {
                  properties: {
                    text: { type: "string" },
                    claims: { type: "array" },
                    entities: { type: "array" },
                  },
                  required: ["text"],
                },
              ],
            },
          ],
        },
      },
    },
  });
});

/** The value at a path through nested objects and arrays, if there is one. */
const valueAt = (value: unknown, path: readonly (string | number)[]) =>
  path.reduce<unknown>(
    (current, key) =>
      typeof current === "object" && current !== null
        ? Object.entries(current).find(([name]) => name === String(key))?.[1]
        : undefined,
    value,
  );

test("Flue's tool schema asks for a reflection's net elements by ID, not kind", () => {
  const variants = valueAt(flueParameters(ledgerAppendSchema), [
    "properties",
    "entries",
    "items",
    "anyOf",
  ]);
  const routes: readonly unknown[] = Array.isArray(variants) ? variants : [];
  const reflection = routes.find(
    (variant) =>
      valueAt(variant, ["items", 0, "const"]) === "reflection/create",
  );
  const address = valueAt(reflection, [
    "items",
    1,
    "properties",
    "netElements",
    "items",
    "properties",
  ]);
  expect(address).toBeDefined();
  expect(Object.keys(address ?? {})).toEqual(["id", "typeId"]);
});

test("the commit tool shows the model the schema Flue showed for it, which has no kind", () => {
  const input = ledgerCommitInputSchemaWith({
    appendSchema: ledgerAppendSchema,
  });
  expect(
    input["~standard"].jsonSchema.input({ target: "draft-2020-12" }),
  ).toEqual(flueParameters(ledgerAppendSchema));
  const hashAppendSchema = ledgerAppendSchemaWith({
    origin: originSchemaWith({ evidencedDescription: "Shared material." }),
  });
  expect(
    JSON.stringify(
      ledgerCommitInputSchemaWith({ appendSchema: hashAppendSchema })[
        "~standard"
      ].jsonSchema.input({ target: "draft-2020-12" }),
    ),
  ).toBe(JSON.stringify(flueParameters(hashAppendSchema)));
  expect(JSON.stringify(flueParameters(ledgerAppendSchema))).not.toMatch(
    /"kind":\{"enum":\["place"/u,
  );
});

test("the model is shown each resolves field's description and no pattern for a comment ID", () => {
  const found: unknown[] = [];
  const visit = (node: unknown) => {
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
    } else if (typeof node === "object" && node !== null) {
      for (const [key, value] of Object.entries(node)) {
        if (key === "resolves") found.push(value);
        visit(value);
      }
    }
  };
  visit(
    ledgerCommitInputSchemaWith({ appendSchema: ledgerAppendSchema })[
      "~standard"
    ].jsonSchema.input({ target: "draft-2020-12" }),
  );
  expect(found).toHaveLength(5);
  for (const resolves of found)
    expect(resolves).toEqual({
      type: "array",
      items: { type: "string" },
      description:
        "Exact IDs of the USER's Ledger comments this entry addresses. Copy each ID exactly as the comment shows it; do not assign one. Resolve a comment with the entry that acts on it; a comment you answer with a question stays open until the USER replies.",
    });
});

test("every mount of the commit tool with one append schema gets the same input", () => {
  const readHistory = async (): Promise<LedgerHistory> => ({ messages: [] });
  const otherSchema = ledgerAppendSchemaWith({ origin: originSchema });
  const [first] = createLedgerTools(readHistory);
  const [second] = createLedgerTools(readHistory, ledgerAppendSchema);
  const [other] = createLedgerTools(readHistory, otherSchema);
  const [otherAgain] = createLedgerTools(readHistory, otherSchema);
  expect(second?.input).toBe(first?.input);
  expect(otherAgain?.input).toBe(other?.input);
  expect(other?.input).not.toBe(first?.input);
});

test("the commit tool refuses arguments the Ledger could not rebuild from history", async () => {
  const input = ledgerCommitInputSchemaWith({
    appendSchema: ledgerAppendSchema,
  });
  const trucks = (name: unknown) => [
    [
      "entity/create",
      { name, kind: "resource", origin: "stated", status: "confirmed" },
    ],
  ];
  const cases = [
    {
      label: 'endTurn as the string "true"',
      raw: { entries: trucks("Trucks"), endTurn: "true" },
      cleaned: trucks("Trucks"),
    },
    {
      label: "endTurn as null",
      raw: { entries: trucks("Trucks"), endTurn: null },
      cleaned: trucks("Trucks"),
    },
    {
      label: "an entity name as a number",
      raw: { entries: trucks(42), endTurn: true },
      cleaned: trucks("42"),
    },
  ];
  const validations = await Promise.all(
    cases.map(({ raw }) => Promise.resolve(input["~standard"].validate(raw))),
  );
  for (const [index, { label, raw, cleaned }] of cases.entries()) {
    expect(validations[index]?.issues, label).toBeDefined();

    // Had the call been cleaned into a valid one and recorded, history would
    // still keep the raw arguments beside the receipt, and the fold reads those.
    const history = settledHistory([toBatch(cleaned)]);
    const part = history.messages[1]?.parts[0] as MutableToolPart | undefined;
    if (part === undefined) throw new Error("Missing fabricated commit part");
    expect(part.output, label).toMatchObject({ status: "recorded" });
    expect(foldCommits(history).rejected, label).toEqual([]);
    part.input = raw;
    const folded = foldCommits(history);
    expect(folded.rejected, label).toEqual(["commit-1"]);
    expect(folded.state.entities, label).toEqual([]);
  }
});

/** The refusal text Flue builds from a native input's issues. */
const refusalOf = async (
  input: ReturnType<typeof ledgerCommitInputSchemaWith>,
  value: unknown,
) => {
  const result = await input["~standard"].validate(value);
  return (result.issues ?? [])
    .map(({ message, path }) => {
      const keys = (path ?? []).map((segment) =>
        typeof segment === "object" ? String(segment.key) : String(segment),
      );
      return keys.length > 0 ? `${message} (at ${keys.join(".")})` : message;
    })
    .join("; ");
};

describe("a refused commit names the field that is wrong", () => {
  const input = ledgerCommitInputSchemaWith({
    appendSchema: ledgerAppendSchema,
  });

  test("an entity whose origin is null", async () => {
    const refusal = await refusalOf(input, {
      entries: [
        ["entity/create", { name: "Trucks", kind: "thing", origin: null }],
      ],
    });
    expect(refusal).toMatch(
      /Invalid type: Expected \("assumed" \| "inferred" \| "evidenced" \| "stated"\) but received null \(at entries\.0\.1\.origin\)/u,
    );
    expect(refusal).not.toMatch(/Expected Array but received Array/u);
    expect(refusal).not.toMatch(/entity\\\/update|claim\/create|"text"/u);
  });

  test.each(retiredKinds)("an entity of the retired kind %s", async (kind) => {
    const refusals = await Promise.all(
      ["entity/create", "entity/update/e1"].map((route) =>
        refusalOf(input, { entries: [[route, { name: "Rework", kind }]] }),
      ),
    );
    for (const refusal of refusals) {
      expect(refusal).toContain('"sequence" | "rule" | "person"');
      expect(refusal).toContain(`but received "${kind}" (at entries.0.1.kind)`);
    }
  });

  test("an update that changes nothing, or gives a new origin no status", async () => {
    const updating = (payload: object) =>
      refusalOf(input, { entries: [["entity/update/e1", payload]] });
    const nothing =
      "Give at least one of name, kind, origin, status or external. (at entries.0.1)";
    expect(await updating({})).toBe(nothing);
    expect(await updating({ resolves: ["n1"] })).toBe(nothing);
    expect(await updating({ origin: "inferred" })).toMatch(
      /^Give a status with an origin other than stated; .+ \(at entries\.0\.1\)$/u,
    );
    expect(await updating({ origin: "stated" })).toBe("");
  });

  test.each([
    ["entity/update/e1", {}, "name"],
    ["entity/update/e1", {}, "kind"],
    ["entity/update/e1", {}, "origin"],
    ["entity/update/e1", {}, "status"],
    ["entity/update/e1", {}, "external"],
    ["entity/create", { name: "Trucks", kind: "thing" }, "external"],
  ])("%s %o with an undefined %s, which JSON would drop", async (...row) => {
    const [route, fields, field] = row;
    expect(
      await refusalOf(input, {
        entries: [[route, { ...fields, [field]: undefined }]],
      }),
    ).toContain(`but received undefined (at entries.0.1.${field})`);
  });

  test("a claim whose entities are null, after a valid entry", async () => {
    const refusal = await refusalOf(input, {
      entries: [
        [
          "entity/create",
          {
            name: "Trucks",
            kind: "resource",
            origin: "stated",
            status: "confirmed",
          },
        ],
        ["claim/create", { text: "Trucks load at night.", entities: null }],
      ],
    });
    expect(refusal).toMatch(
      /Invalid type: Expected Array but received null \(at entries\.1\.1\.entities\)/u,
    );
    expect(refusal).not.toMatch(/entries\.0/u);
    expect(refusal).not.toMatch(/"entity\/create"|"reflection\/create"/u);
  });

  test("a reflection whose net element ID is a number", async () => {
    const refusal = await refusalOf(input, {
      entries: [
        [
          "reflection/create",
          { text: "Dryer capacity.", netElements: [{ id: 3 }] },
        ],
      ],
    });
    expect(refusal).toMatch(/\(at entries\.0\.1\.netElements\.0\.id\)/u);
    expect(refusal).not.toMatch(/"entity\/create"|"claim\/create"/u);
  });

  test("an entry whose route is not a known route names each route it could be", async () => {
    const refusal = await refusalOf(input, {
      entries: [["entity/creat", { name: "Trucks" }]],
    });
    expect(refusal).toMatch(
      /Invalid type: Expected "entity\/create" but received "entity\/creat" \(at entries\.0\.0\)/u,
    );
    expect(refusal).toMatch(/Expected "obligation\/create"/u);
    expect(refusal).not.toMatch(/entries\.0\.1/u);
  });

  test("the HASH agent's append schema refuses the same way", async () => {
    const hashInput = ledgerCommitInputSchemaWith({
      appendSchema: ledgerAppendSchemaWith({
        origin: originSchemaWith({ evidencedDescription: "Shared material." }),
      }),
    });
    const refusal = await refusalOf(hashInput, {
      entries: [
        ["entity/create", { name: "Trucks", kind: "thing", origin: null }],
      ],
    });
    expect(refusal).toMatch(/but received null \(at entries\.0\.1\.origin\)/u);
    expect(refusal).not.toMatch(/claim\/create/u);
  });

  test("a comment ID that is not one names the field and says what a comment ID is", async () => {
    const refusal = await refusalOf(input, {
      entries: [
        [
          "entity/create",
          { name: "Trucks", kind: "resource", resolves: ["x1"] },
        ],
      ],
    });
    expect(refusal).toBe(
      `Invalid comment ID: Expected the ID of one of the USER's Ledger comments, copied exactly as the comment shows it, but received "x1" (at entries.0.1.resolves.0)`,
    );
  });

  test("refusals of the call itself keep their text", async () => {
    const trucks = [
      "entity/create",
      {
        name: "Trucks",
        kind: "resource",
        origin: "stated",
        status: "confirmed",
      },
    ];
    expect(await refusalOf(input, { entries: [trucks], endTurn: "true" })).toBe(
      'Invalid type: Expected boolean but received "true" (at endTurn)',
    );
    expect(await refusalOf(input, {})).toBe(
      'Invalid key: Expected "entries" but received undefined (at entries)',
    );
    expect(await refusalOf(input, { entries: "none" })).toBe(
      'Invalid type: Expected Array but received "none" (at entries)',
    );
    expect(await refusalOf(input, { entries: [null] })).toBe(
      "Invalid type: Expected Array but received null (at entries.0)",
    );
  });
});

/** A batch whose reflection names the dryer place with each address given. */
const dryerReflection = (netElements: unknown[]) => [
  [
    "entity/create",
    {
      name: "Available dryer",
      kind: "resource",
      origin: "stated",
      status: "confirmed",
    },
  ],
  [
    "reflection/create",
    {
      text: "The place represents available dryer capacity.",
      netElements,
      entities: ["$0"],
    },
  ],
];

describe("a kind the model sends on a net element address", () => {
  test("is dropped: the commit records the same IDs and records as one without", async () => {
    const plain = await runCommit([], dryerReflection([{ id: "p-dryer" }]));
    for (const kind of ["place", "transition", "banana"]) {
      const kinded = await runCommit(
        [],
        dryerReflection([{ kind, id: "p-dryer" }]),
      );
      expect(kinded, kind).toEqual({
        ...plain,
        notes: [droppedKindsNote(1)],
      });
    }
    expect(plain).not.toHaveProperty("notes");
  });

  test("is noted on the receipt with how many addresses carried one", async () => {
    const receipt = await runCommit(
      [],
      dryerReflection([
        { kind: "place", id: "p-dryer" },
        { kind: "transition", id: "t-dry" },
        { id: "t-load" },
      ]),
    );
    expect(receipt).toMatchObject({
      status: "recorded",
      notes: [droppedKindsNote(2)],
    });
    expect(droppedKindsNote(2)).toBe(
      "Ignored the kind on 2 net element addresses: the system looks it up, so leave it out.",
    );
  });

  test("is counted in the model's raw reply, as the live probe counts it", () => {
    expect(
      droppedAddressKinds({
        entries: dryerReflection([
          { kind: "place", id: "p-dryer" },
          { id: "t-load" },
        ]),
      }),
    ).toBe(1);
    expect(
      droppedAddressKinds({ entries: dryerReflection([{ id: "p-dryer" }]) }),
    ).toBe(0);
  });

  test("folds the same live and replayed", async () => {
    const commit = async (entries: unknown) => {
      const output = await runCommit([], entries);
      const history: LedgerHistory = {
        messages: [
          { id: "turn-1", role: "user", parts: [] },
          {
            id: "response-1",
            role: "assistant",
            parts: [
              {
                ...commitPart("commit-1", []),
                input: { entries },
                state: "output-available",
                output,
              },
            ],
          },
        ],
      };
      return foldCommits(history);
    };
    const plain = await commit(dryerReflection([{ id: "p-dryer" }]));
    const kinded = await commit(
      dryerReflection([{ kind: "place", id: "p-dryer" }]),
    );
    expect(kinded.rejected).toEqual([]);
    expect(kinded.state).toEqual(plain.state);
    expect(kinded.state.reflections[0]?.netElements).toEqual([
      { id: "p-dryer" },
    ]);
  });

  test("an address without an ID is refused as before", async () => {
    const input = ledgerCommitInputSchemaWith({
      appendSchema: ledgerAppendSchema,
    });
    for (const address of [{ kind: "place" }, { id: "" }, {}]) {
      const result = await input["~standard"].validate({
        entries: dryerReflection([address]),
      });
      expect(result.issues, JSON.stringify(address)).toBeDefined();
    }
    expect(
      v.safeParse(ledgerAppendSchema, {
        entries: dryerReflection([{ kind: "place", id: "p-dryer" }]),
      }).success,
    ).toBe(false);
  });
});

/** Commits `entries` after the settled batches, and folds them all. */
const commitAndFold = async (prior: readonly Batch[], entries: Batch) => {
  const receipt = await runCommit(prior, entries);
  if (receipt.status !== "recorded") throw new Error(JSON.stringify(receipt));
  const { state } = foldCommits(settledHistory([...prior, entries]));
  return { receipt, state };
};

/** The claims that stand: none replaced, stale, open or in a conflict. */
const standingClaims = (state: LedgerState) => {
  const { sections, excluded } = projectLedger(state);
  const standing = new Set<LedgerState["claims"][0]>();
  const visit = (claims: readonly ProjectedClaim[]) => {
    for (const { record, refinements } of claims) {
      standing.add(record);
      visit(refinements);
    }
  };
  for (const { claims } of [
    ...sections.flatMap(({ kinds }) =>
      kinds.flatMap(({ entities }) => entities),
    ),
    ...excluded,
  ])
    visit(claims);
  return [...standing];
};

const claimsOn = (state: LedgerState, kind: string) => {
  const ofKind = state.entities
    .filter((entity) => entity.kind === kind)
    .map(({ address }) => address);
  return standingClaims(state).filter(({ entities }) =>
    entities.some((address) => ofKind.includes(address)),
  );
};

const isStatedAndConfirmed = ({ origin, status }: LedgerState["claims"][0]) =>
  origin === "stated" && status === "confirmed";

/** Whether a metric is recorded, an objective and a constraint each have a standing stated, confirmed claim, and only open claims are anything else. */
const hasStatedObjectiveAndConstraint = (state: LedgerState) =>
  state.entities.some(({ kind }) => kind === "metric") &&
  ["objective", "constraint"].every((kind) =>
    claimsOn(state, kind).some(isStatedAndConfirmed),
  ) &&
  state.claims.every(
    (claim) => claim.status === "open" || isStatedAndConfirmed(claim),
  );

const hasTwoStatedConstraints = (state: LedgerState) =>
  claimsOn(state, "constraint").filter(isStatedAndConfirmed).length >= 2;

type Committed = Awaited<ReturnType<typeof commitAndFold>>;

/** The obligations the last commit issued and left owed. */
const newlyOwed = ({ receipt, state }: Committed) => {
  const owed = receipt.owed?.map(({ id }) => id) ?? [];
  return state.obligations.filter(
    ({ address }) => receipt.ids.includes(address) && owed.includes(address),
  );
};

/** Whether the last commit issued an obligation, still owed, that cites an assumed, tentative claim it also issued and that stands. */
const owesCheckOnNewStandIn = (committed: Committed) => {
  const standIns = standingClaims(committed.state)
    .filter(
      ({ address, origin, status }) =>
        committed.receipt.ids.includes(address) &&
        origin === "assumed" &&
        status === "tentative",
    )
    .map(({ address }) => address);
  return newlyOwed(committed).some(({ claims }) =>
    claims?.some((claim) => standIns.includes(claim)),
  );
};

/** Whether the last commit issued an obligation, still owed, that rests on a case, directly or through its claims. */
const owesCheckOnCase = (committed: Committed) =>
  traceLedger(committed.state, {
    records: newlyOwed(committed).map(({ address }) => address),
  }).entities.some(({ kind }) => kind === "case");

/** An open claim on `entity` that supersedes `claim`. */
const reopening = (claim: string, entity: string) => [
  "claim/create",
  {
    text: "It is not certain after all.",
    entities: [entity],
    origin: "stated",
    status: "open",
    supersedes: [claim],
  },
];

/** A stated, confirmed claim on `entity`. */
const onEntity = (text: string, entity: string, edges: object = {}) => [
  "claim/create",
  { text, entities: [entity], origin: "stated", status: "confirmed", ...edges },
];

const waitRecords = ({
  averageOn = ["$0", "$1"],
  maximumStatus = "confirmed",
  added = [] as unknown[],
} = {}) =>
  toBatch([
    ["entity/create", { name: "Patient wait", kind: "metric" }],
    ["entity/create", { name: "Shorter waits", kind: "objective" }],
    ["entity/create", { name: "Longest wait", kind: "constraint" }],
    [
      "claim/create",
      {
        text: "An average wait under 4 hours counts as success.",
        entities: averageOn,
      },
    ],
    [
      "claim/create",
      {
        text: "No patient waits more than 12 hours.",
        entities: ["$0", "$2"],
        status: maximumStatus,
      },
    ],
    ...added,
  ]);

test.each([
  ["an average and a maximum on entities of their own", {}, true],
  ["a maximum left open", { maximumStatus: "open" }, false],
  ["an objective with no claim", { averageOn: ["$0"] }, false],
  [
    "an objective whose claim an open one superseded",
    { added: [reopening("$3", "$1")] },
    false,
  ],
  [
    "a maximum another account contradicts",
    {
      added: [
        onEntity("Some wait up to 16 hours.", "$2", { contradicts: ["$4"] }),
      ],
    },
    false,
  ],
])(
  "the check for a stated objective and constraint judges %s",
  async (_case, records, expected) => {
    const { state } = await commitAndFold([], waitRecords(records));
    expect(hasStatedObjectiveAndConstraint(state)).toBe(expected);
  },
);

test.each([
  ["two restrictions", [], true],
  [
    "two restrictions, one superseded by an open claim",
    [reopening("$3", "$1")],
    false,
  ],
  [
    "a contradicting pair of restrictions",
    [
      reopening("$3", "$1"),
      onEntity("A logger may reach 12 °C.", "$0", { contradicts: ["$2"] }),
    ],
    false,
  ],
  [
    "two restrictions once the USER has settled which holds",
    [
      onEntity("A logger may reach 12 °C.", "$0", { contradicts: ["$2"] }),
      onEntity("A logger stays between 2 and 12 °C.", "$0", {
        supersedes: ["$2", "$4"],
      }),
    ],
    true,
  ],
  [
    "two restrictions, one resting on an open claim",
    [
      reopening("$3", "$1"),
      onEntity("Proof is late after 54 hours.", "$1", { derivedFrom: ["$4"] }),
    ],
    false,
  ],
  [
    "two restrictions, one resting on a claim that stands",
    [
      reopening("$3", "$1"),
      onEntity("A logger past 8 °C fails.", "$0", { derivedFrom: ["$2"] }),
    ],
    true,
  ],
])(
  "the check for two stated constraints judges %s",
  async (_case, added, expected) => {
    const { state } = await commitAndFold(
      [],
      toBatch([
        ["entity/create", { name: "Logger temperature", kind: "constraint" }],
        ["entity/create", { name: "Proof of delivery", kind: "constraint" }],
        [
          "claim/create",
          { text: "A logger stays between 2 and 8 °C.", entities: ["$0"] },
        ],
        [
          "claim/create",
          {
            text: "Proof is accepted within 54 hours of pickup.",
            entities: ["$1"],
          },
        ],
        ...added,
      ]),
    );
    expect(hasTwoStatedConstraints(state)).toBe(expected);
  },
);

const overflowRecords = ({
  cites = { entities: ["$0"], claims: ["$1"] } as object,
  added = [] as unknown[],
} = {}) =>
  toBatch([
    [
      "entity/create",
      {
        name: "The 2 July overflow",
        kind: "case",
        origin: "stated",
        status: "confirmed",
      },
    ],
    [
      "claim/create",
      {
        text: "On 2 July the level read 5.1 m at 02:00 and 5.8 m at 02:20, and the tank spilled.",
        entities: ["$0"],
        origin: "stated",
        status: "confirmed",
      },
    ],
    [
      "obligation/create",
      {
        text: "A run at the current settings reproduces the 2 July overflow.",
        ...cites,
      },
    ],
    ...added,
  ]);

const overflowCase = overflowRecords();

test.each([
  ["an owed check on the case", {}, true],
  [
    "a check that reaches the case through a claim",
    { cites: { claims: ["$1"] } },
    true,
  ],
  [
    "a check discharged in the same commit",
    {
      added: [
        ["reflection/create", { text: "It overflowed.", discharges: ["$2"] }],
      ],
    },
    false,
  ],
])(
  "the check for an owed reproduction judges %s",
  async (_case, records, expected) => {
    const committed = await commitAndFold([], overflowRecords(records));
    expect(owesCheckOnCase(committed)).toBe(expected);
  },
);

const standInRecords = ({
  origin = "assumed",
  status = "tentative",
  cites = "$1",
  added = [] as unknown[],
} = {}) =>
  toBatch([
    ["entity/create", { name: "Pump flow rate", kind: "variable" }],
    [
      "claim/create",
      { text: "The pump moves 40 l/s.", entities: ["$0"], origin, status },
    ],
    [
      "obligation/create",
      {
        text: "4.9 m stays best when the pump moves 25 to 55 l/s.",
        claims: [cites],
      },
    ],
    ...added,
  ]);

test.each([
  ["an owed check on a new stand-in", {}, true],
  ["a check on an earlier claim only", { cites: "c1" }, false],
  [
    "a check discharged in the same commit",
    { added: [["reflection/create", { text: "Varied.", discharges: ["$2"] }]] },
    false,
  ],
  [
    "a stand-in an open claim superseded",
    { added: [reopening("$1", "$0")] },
    false,
  ],
  [
    "a stand-in the USER's account contradicts",
    { added: [onEntity("It moves 55 l/s.", "$0", { contradicts: ["$1"] })] },
    false,
  ],
  ["a confirmed stand-in", { status: "confirmed" }, false],
  ["a stated stand-in", { origin: "stated" }, false],
])(
  "the check for an owed stand-in judges %s",
  async (_case, records, expected) => {
    const committed = await commitAndFold(
      [overflowCase],
      standInRecords(records),
    );
    expect(owesCheckOnNewStandIn(committed)).toBe(expected);
    expect(committed.receipt.owed?.map(({ id }) => id)).toContain("o1");
  },
);

test("an average and a maximum stay separate records, and a later turn discharges one of their two checks", async () => {
  const waits = waitRecords();
  const owing = toBatch([
    [
      "obligation/create",
      { text: "A run reports the average wait.", claims: ["c1"] },
    ],
    [
      "obligation/create",
      { text: "A run reports the longest wait.", claims: ["c2"] },
    ],
  ]);
  const owedAfter = async (prior: readonly Batch[], entries: Batch) => {
    const { receipt, state } = await commitAndFold(prior, entries);
    const projection = projectLedger(state);
    return {
      projection,
      receiptOwed: receipt.owed?.map(({ id }) => id),
      projectedOwed: projection.owed.map(({ record }) => record.address),
    };
  };

  const before = await owedAfter([waits], owing);
  expect(
    before.projection.sections.flatMap(({ kinds }) =>
      kinds.flatMap(({ kind, entities }) =>
        entities.map(({ claims }) => [
          kind,
          claims.map(({ record }) => record.address),
        ]),
      ),
    ),
  ).toEqual([
    ["metric", ["c1", "c2"]],
    ["objective", ["c1"]],
    ["constraint", ["c2"]],
  ]);
  expect(before.receiptOwed).toEqual(["o1", "o2"]);
  expect(before.projectedOwed).toEqual(["o1", "o2"]);

  const after = await owedAfter(
    [waits, owing],
    toBatch([
      [
        "reflection/create",
        { text: "The run averaged 3.5 hours.", discharges: ["o1"] },
      ],
    ]),
  );
  expect(after.receiptOwed).toEqual(["o2"]);
  expect(after.projectedOwed).toEqual(["o2"]);
});

const live = process.env.BRUNCH_LIVE_MODEL_TESTS === "1";

describe.skipIf(!live).concurrent("kind enums with a live model", () => {
  const commitInput = ledgerCommitInputSchemaWith({
    appendSchema: ledgerAppendSchema,
  });
  /**
   * Sends one message with the commit tool; fails unless the call parses and
   * names no net element's kind. The tool drops a kind written on an
   * address, but the model is shown a schema without one, so a kind here is
   * drift from what it was shown.
   */
  const append = async (
    message: string,
    {
      observation = "",
      prior = [],
    }: { observation?: string; prior?: readonly Batch[] } = {},
  ) => {
    const ledger =
      prior.length === 0
        ? "There are no existing entities or claims, so use only create routes."
        : `The ledger already holds the records below; reference them by their IDs and use create routes for new records.\n\n${renderLedgerMarkdown(projectLedger(foldCommits(settledHistory(prior)).state))}\n\n`;
    const models = createModels();
    models.setProvider(anthropicProvider());
    models.setProvider(openaiProviderWithAddedModels());
    const specifier = selectChatModelSpecifier();
    const slash = specifier.indexOf("/");
    const model = models.getModel(
      specifier.slice(0, slash),
      specifier.slice(slash + 1),
    );
    if (!model) throw new Error(`Unknown model ${specifier}`);
    const thinking = selectChatThinking();
    const context: Context = {
      systemPrompt: `You keep the record of a modelling conversation. USER means the interviewee whose account is being elicited. ${ledger} Record the USER's latest message by calling ${brunchTools.ledgerCommit} exactly once. Each entry is exactly [route, payload]. Do not assign IDs or submit turns; relationships use $index references to positions in this call's entire entries queue. Do not reply in text. ${observation}`,
      messages: [{ role: "user", content: message, timestamp: Date.now() }],
      tools: [
        {
          name: brunchTools.ledgerCommit,
          description: commitToolDescription,
          parameters: commitInput["~standard"].jsonSchema.input({
            target: "draft-2020-12",
          }),
        },
      ],
    };
    const response = await models.completeSimple(model, context, {
      reasoning: thinking === "off" ? undefined : thinking,
    });
    if (response.stopReason === "error")
      throw new Error(response.errorMessage ?? "Model request failed");
    const calls = response.content.filter((block) => block.type === "toolCall");
    expect(calls).toHaveLength(1);
    const call = calls[0];
    if (call?.type !== "toolCall")
      throw new Error(
        `No ${brunchTools.ledgerCommit} call: ${response.stopReason}`,
      );
    expect(call.name).toBe(brunchTools.ledgerCommit);
    expect(
      droppedAddressKinds(call.arguments),
      "net element addresses written with a kind",
    ).toBe(0);
    const recorded = await validated(commitInput, call.arguments);
    if (prior.length === 0)
      for (const [route] of recorded.entries)
        expect(route).not.toMatch(/\/update\//);
    const entities = recorded.entries.flatMap(([route, payload]) =>
      route === "entity/create" ? [payload] : [],
    );
    const claims = recorded.entries.flatMap(([route, payload]) =>
      route === "claim/create" ? [payload] : [],
    );
    const reflections = recorded.entries.flatMap(([route, payload]) =>
      route === "reflection/create" ? [payload] : [],
    );
    if (prior.length === 0) {
      expect(entities.length).toBeGreaterThan(0);
      expect(claims.length).toBeGreaterThan(0);
    }
    for (const entity of entities) {
      expect(entity).not.toHaveProperty("id");
    }
    for (const claim of claims) {
      expect(claim).not.toHaveProperty("id");
      expect(claim).not.toHaveProperty("turn");
      for (const reference of claim.entities)
        expect(reference).toMatch(/^(\$\d+|e\d+)$/);
    }
    for (const reflection of reflections) {
      expect(reflection).not.toHaveProperty("revision");
      expect(reflection).not.toHaveProperty("turn");
      for (const reference of [
        ...(reflection.claims ?? []),
        ...(reflection.entities ?? []),
      ])
        expect(reference).toMatch(/^(\$\d+|[ec]\d+)$/);
    }
    const { receipt, state } = await commitAndFold(prior, recorded.entries);
    expect(receipt.ids).toHaveLength(recorded.entries.length);
    recorded.entries.forEach(([route], index) => {
      const prefix = route.startsWith("entity/")
        ? "e"
        : route === "claim/create"
          ? "c"
          : route === "obligation/create"
            ? "o"
            : "r";
      expect(receipt.ids[index]).toMatch(new RegExp(`^${prefix}\\d+$`));
    });
    return { receipt, state };
  };

  test("records a metric, and stated, confirmed claims on an objective and a constraint", async () => {
    const { state } = await append(
      "What I care about is how long patients wait in A&E. We need to bring that down: an average under 4 hours would count as a success, and no patient should ever wait more than 12 hours.",
    );
    expect(hasStatedObjectiveAndConstraint(state), JSON.stringify(state)).toBe(
      true,
    );
  }, 120_000);

  test("records two stated, confirmed claims on constraints for two restrictions given with their timing", async () => {
    const { state } = await append(
      "Every logger has to stay between 2 and 8 °C; a shipment must never record outside that range. And proof of delivery has to be accepted within 54 hours of signed pickup.",
    );
    expect(hasTwoStatedConstraints(state), JSON.stringify(state)).toBe(true);
  }, 120_000);

  // Recording the unknown timing as an open claim comes from the system
  // prompt, which this harness does not load; `probe:turn` exercises it.
  test("records a stated, confirmed claim on a constraint given without its timing", async () => {
    const { state } = await append(
      "30 °C rack inlet is the incident limit we plan against.",
    );
    expect(
      claimsOn(state, "constraint").filter(isStatedAndConfirmed),
      JSON.stringify(state),
    ).not.toHaveLength(0);
  }, 120_000);

  test("records an undecided resource as stated and tentative", async () => {
    const { state } = await append(
      "We might use agency nurses, but I haven't decided yet. If we do, only how many are free matters, not who they are.",
    );
    expect(state.entities).toContainEqual(
      expect.objectContaining({
        kind: "resource",
        origin: "stated",
        status: "tentative",
      }),
    );
  }, 120_000);

  test("records two horizons, each with a claim on it", async () => {
    const { state } = await append(
      "We need two horizons: 13 weeks for staffing decisions and 104 weeks for investment decisions.",
    );
    const horizons = state.entities.filter(({ kind }) => kind === "horizon");
    expect(horizons).toHaveLength(2);
    expect(standingClaims(state).flatMap(({ entities }) => entities)).toEqual(
      expect.arrayContaining(horizons.map(({ address }) => address)),
    );
  }, 120_000);

  test("records a signal and a device, each with a claim on it", async () => {
    const { state } = await append(
      "The pump controller switches the pump on the tank level reading it gets over the radio every five minutes, and sometimes those readings drop.",
    );
    expect(claimsOn(state, "signal")).not.toHaveLength(0);
    expect(claimsOn(state, "device")).not.toHaveLength(0);
  }, 120_000);

  test("records the session's time as an appetite, not a horizon", async () => {
    const { state } = await append(
      "I've only got about half an hour for this today.",
    );
    const kinds = state.entities.map(({ kind }) => kind);
    expect(kinds).toContain("appetite");
    expect(kinds).not.toContain("horizon");
  }, 120_000);

  test("one tuple queue connects elicitation to an explained construction choice", async () => {
    const placeId = "73bb8e88-a8d7-4a81-99e1-8398b928d6d3";
    const { state } = await append(
      "We have one dryer. Each batch holds it for the whole drying operation.",
      {
        observation:
          `For this isolated demo, the construction observation is a fixture: ` +
          `a net tool successfully created a place with ID ${placeId}, ` +
          `name Available dryer, and one capacity token. ` +
          `This change addresses the USER's dryer-capacity assertion. ` +
          `In the same ledger_commit call, record at least one reflection that ` +
          `references the created place in netElements by ID, ` +
          `links the addressed claims and the dryer entity with $index references, ` +
          `and explains the representation. ` +
          `Batch hold/release wiring has not been added; note that consequential omission in reflection text.`,
      },
    );

    const placeReflections = state.reflections.filter((reflection) =>
      (reflection.netElements ?? []).some(({ id }) => id === placeId),
    );
    const resources = state.entities
      .filter(({ kind }) => kind === "resource")
      .map(({ address }) => address);
    expect(
      placeReflections
        .flatMap(({ entities = [] }) => entities)
        .filter((address) => resources.includes(address)),
    ).not.toHaveLength(0);
    expect(
      placeReflections.flatMap(({ claims = [] }) => claims),
    ).not.toHaveLength(0);
    expect(
      state.reflections.some(({ text }) => /hold|release/i.test(text)),
    ).toBe(true);
  }, 120_000);

  test("records an incident as a case the model owes a check to reproduce", async () => {
    const committed = await append(
      "It overflowed on the night of 2 July, after the storm. The 02:00 reading said 5.1 m, the pump came on at 02:10, and by the 02:20 reading it was at 5.8 m and spilling. That's the kind of night we want the model to help us stop.",
    );
    expect(owesCheckOnCase(committed), JSON.stringify(committed)).toBe(true);
  }, 120_000);

  test("discharges a case's obligation with the run that reproduced it", async () => {
    const { receipt, state } = await append(
      "So, does the model reproduce 2 July?",
      {
        prior: [overflowCase],
        observation:
          `For this isolated demo, the construction observation is a fixture: ` +
          `an experiment tool ran the net at the current settings with the 2 July storm inflow. ` +
          `The simulated level read 5.1 m at 02:00, the pump started at 02:10, and the level reached 5.8 m at 02:20 and spilled.`,
      },
    );
    expect(
      state.reflections.flatMap(({ discharges = [] }) => discharges),
    ).toContain("o1");
    expect(state.claims.map(({ origin }) => origin)).not.toContain("evidenced");
    expect(receipt).not.toHaveProperty("owed");
  }, 120_000);

  test("owes a check that cites a new assumed, tentative claim, beside the earlier one", async () => {
    const committed = await append("Fine, what did it find?", {
      prior: [overflowCase],
      observation:
        `For this isolated demo, the construction observation is a fixture: ` +
        `the USER never gave the pump's flow rate, so a net tool built the pump transition with a placeholder of 40 l/s. ` +
        `An optimization over the pump's switch-on level then found 4.9 m best: no overflow on the 2 July inflow. ` +
        `In the same ledger_commit call, record a claim about the stand-in and an obligation for the sensitivity check it owes, which cites that claim with a $index reference.`,
    });
    expect(owesCheckOnNewStandIn(committed), JSON.stringify(committed)).toBe(
      true,
    );
    expect(committed.receipt.owed?.map(({ id }) => id)).toContain("o1");
    expect(committed.state.claims.map(({ origin }) => origin)).not.toContain(
      "evidenced",
    );
  }, 120_000);
});
