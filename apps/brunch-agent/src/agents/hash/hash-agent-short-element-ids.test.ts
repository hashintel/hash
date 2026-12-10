/**
 * The HASH agent as it mounts, with Flue's hooks captured and its history
 * read from a recorded conversation: its projection shows short element IDs
 * and keeps the version-load note, its Ledger tools and `ledger_query_basis`
 * resolve the short IDs the conversation assigned, and its graph reads and
 * Save are left as they were. No provider or browser is involved.
 */
import { toJsonSchema } from "@valibot/to-json-schema";
import * as v from "valibot";
import { beforeEach, describe, expect, test, vi } from "vitest";

import {
  brunchTools,
  ledgerAppendOutputSchema,
  petrinautContextualUserMessageBody,
  petrinautSubmissionContext,
} from "@hashintel/brunch-agent";

import { createBrunchContextProjection } from "../../shared/context-projection.ts";
import { withPetrinautVersionLoadNotes } from "./petrinaut/version-load-note.ts";

import type {
  ContextProjection,
  ContextProjectionEntry,
  FlueLogger,
  ToolStep,
} from "@flue/runtime";
import type { FlueConversationSnapshot } from "@flue/sdk";

/** A mounted tool, as the agent hands it to Flue. */
type MountedTool = {
  readonly name: string;
  readonly input: unknown;
  readonly run: (context: {
    readonly data: unknown;
    readonly toolCallId: string;
    readonly log: FlueLogger;
    readonly step?: ToolStep;
  }) => Promise<unknown>;
};

const mounted = vi.hoisted(() => ({
  history: undefined as unknown,
  agentStart: [] as (() => Promise<void>)[],
  projections: [] as unknown[],
  tools: new Map<string, unknown>(),
}));
vi.mock("@flue/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@flue/runtime")>()),
  useContextProjection: (projection: unknown) => {
    mounted.projections.push(projection);
  },
  useAgentStart: (start: () => Promise<void>) => {
    mounted.agentStart.push(start);
  },
  useInitialData: () => ({
    binding: { conversationId: "conversation", documentId: "document" },
  }),
  useDelivery: () => ({ kind: "user", body: "Model the bank." }),
  useInstruction: () => {},
  useModel: () => {},
  useSkill: () => {},
  usePersistentState: (_key: string, initialValue: unknown) => [
    initialValue,
    () => {},
  ],
  useTool: (tool: { name: string }) => {
    mounted.tools.set(tool.name, tool);
  },
}));
vi.mock("@flue/runtime/routing", () => ({
  createAgentRouter: () => ({ fetch: () => new Response(null) }),
}));
// The agent reads its history through a Flue client of its own router.
vi.mock("@flue/sdk", () => ({
  createFlueClient: () => ({ history: async () => mounted.history }),
}));
// Only the Flue build packages skills; these tests don't read them.
vi.mock("./skills/eliciting/SKILL.md", () => ({
  default: { name: "eliciting" },
}));
vi.mock("./skills/modelling/SKILL.md", () => ({
  default: { name: "modelling" },
}));
vi.mock("./skills/petrinaut/SKILL.md", () => ({
  default: { name: "petrinaut" },
}));
vi.mock("./skills/hash-graph/SKILL.md", () => ({
  default: { name: "hash-graph" },
}));
vi.mock("../petrinaut/skills/eliciting/SKILL.md", () => ({
  default: { name: "eliciting" },
}));
vi.mock("../petrinaut/skills/modelling/SKILL.md", () => ({
  default: { name: "modelling" },
}));
vi.mock("../petrinaut/skills/petrinaut/SKILL.md", () => ({
  default: { name: "petrinaut" },
}));

const queue = "804f5a1e-0000-4000-8000-000000000001";
const serve = "622c0d3a-0000-4000-8000-000000000002";
const done = "804f9b2c-0000-4000-8000-000000000003";
/** A HASH entity's ID: a UUID, but no element of the net. */
const entityId = "804f7777-0000-4000-8000-00000000000e";

const net = {
  places: [{ id: queue, name: "Queue", colorId: null, dynamicsEnabled: false }],
  transitions: [
    {
      id: serve,
      name: "Serve",
      inputArcs: [{ placeId: queue, weight: 1, type: "standard" }],
      outputArcs: [],
      lambdaType: "predicate",
      lambdaCode: "",
      transitionKernelCode: "",
    },
  ],
  types: [],
  parameters: [],
  differentialEquations: [],
};
const netWithDone = {
  ...net,
  places: [
    ...net.places,
    { id: done, name: "Done", colorId: null, dynamicsEnabled: false },
  ],
};

const readEnvelope = (definition: object) => ({
  brunchBrowserResult: true,
  output: { title: "Bank", definition, extensions: {} },
  metadata: { documentRevision: { before: "r1" } },
});

const changeEnvelope = {
  brunchBrowserResult: true,
  output: { applied: true, title: "Updated place Queue" },
  metadata: {
    documentRevision: { before: "r1", after: "r2" },
    readBack: netWithDone,
  },
  resolvedElementIds: { "804f": queue },
};

/** A HASH conversation that read the net, then renamed the queue by its short ID. */
const historyWith = (
  ...parts: readonly Record<string, unknown>[]
): FlueConversationSnapshot =>
  ({
    messages: [
      {
        id: "turn-1",
        role: "user",
        purpose: "user",
        parts: [{ type: "text", text: "Customers queue, then are served." }],
      },
      {
        id: "response-1",
        role: "assistant",
        purpose: "assistant",
        parts: [
          {
            type: "dynamic-tool",
            toolCallId: "read-1",
            toolName: "petrinaut_get_net",
            state: "output-available",
            input: { editor_id: "process-editor", detail: "structure" },
            output: readEnvelope(net),
          },
          {
            type: "dynamic-tool",
            toolCallId: "rename-1",
            toolName: "petrinaut_update_place",
            state: "output-available",
            input: {
              editor_id: "process-editor",
              placeId: "804f",
              update: { name: "Queue" },
            },
            output: changeEnvelope,
          },
          ...parts,
        ],
      },
    ],
  }) as unknown as FlueConversationSnapshot;

const log = () => ({
  info: vi.fn<FlueLogger["info"]>(),
  warn: vi.fn<FlueLogger["warn"]>(),
  error: vi.fn<FlueLogger["error"]>(),
});
const step: ToolStep = { do: async (_name, fn) => await fn() };

/** Mounts the HASH agent for one conversation, reading `history`. */
const mountHashAgent = async (history: FlueConversationSnapshot) => {
  mounted.history = history;
  mounted.agentStart.length = 0;
  mounted.projections.length = 0;
  mounted.tools.clear();
  const { HashAgent: renderAgent } = await import("./agent.ts");
  renderAgent({ id: crypto.randomUUID() });
  const [projection] = mounted.projections as ContextProjection[];
  if (!projection) throw new Error("No context projection was mounted.");
  const tool = (name: string): MountedTool => {
    const found = mounted.tools.get(name);
    if (!found) throw new Error(`${name} is not mounted.`);
    return found as MountedTool;
  };
  /** Runs a tool on a call as Flue does: its own validator judges the input first. */
  const run = async (name: string, written: unknown, toolCallId = "call") => {
    const mountedTool = tool(name);
    const validated = await (
      mountedTool.input as {
        "~standard": {
          validate: (
            value: unknown,
          ) => Promise<{ value?: unknown; issues?: unknown }>;
        };
      }
    )["~standard"].validate(written);
    if (validated.issues) throw new Error(JSON.stringify(validated.issues));
    const result = await mountedTool.run({
      data: validated.value,
      toolCallId,
      log: log(),
      step,
    });
    return typeof result === "object" && result !== null && "output" in result
      ? result.output
      : undefined;
  };
  const startDelivery = async () => {
    for (const start of mounted.agentStart) await start();
  };
  return { projection, tool, run, startDelivery };
};

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("BRUNCH_CHAT_MODEL", "claude-sonnet-4-6");
  vi.stubEnv("BRUNCH_CHAT_THINKING", "");
});

const toolResult = (
  toolCallId: string,
  toolName: string,
  recorded: unknown,
): ContextProjectionEntry => ({
  id: `result-${toolCallId}`,
  message: {
    role: "toolResult",
    toolCallId,
    toolName,
    isError: false,
    content: [{ type: "text", text: JSON.stringify(recorded) }],
  },
});

const textOf = (entry: ContextProjectionEntry | undefined): string =>
  entry?.message.role === "toolResult"
    ? entry.message.content
        .flatMap((part) => (part.type === "text" ? [part.text] : []))
        .join("")
    : "";

const earlierVersion = {
  id: "load-1",
  decisionTime: "2026-10-27T10:00:00.000Z",
};

const userTurn: ContextProjectionEntry = {
  id: "user",
  message: {
    role: "user",
    content: petrinautContextualUserMessageBody({
      userText: "Carry on from the version I loaded.",
      diagnosticsContext: "",
      submissionContext: petrinautSubmissionContext({
        words: [],
        versionLoad: earlierVersion,
      }),
    }),
  },
};

describe("the HASH agent's projection", () => {
  test.each(["outline", "structure", "full"] as const)(
    "shows a petrinaut_get_net read at %s detail with short IDs",
    async (detail) => {
      const { projection } = await mountHashAgent(historyWith());
      const definition =
        detail === "full"
          ? {
              ...net,
              places: net.places.map((place) => ({ ...place, x: 0, y: 0 })),
            }
          : net;
      const [, read] = projection([
        userTurn,
        toolResult("read-1", "petrinaut_get_net", readEnvelope(definition)),
      ]);
      const shown = textOf(read);
      expect(shown).toContain('"id":"804f"');
      expect(shown).toContain('"id":"622c"');
      expect(shown).toContain('"placeId":"804f"');
      expect(shown).not.toContain(queue);
      expect(shown).not.toContain(serve);
    },
  );

  test("shows a change's result and its read-back with short IDs, and the version-load note as before", async () => {
    const { projection, startDelivery } = await mountHashAgent(historyWith());
    await startDelivery();
    const entries = [
      userTurn,
      toolResult("read-1", "petrinaut_get_net", readEnvelope(net)),
      toolResult("rename-1", "petrinaut_update_place", {
        ...changeEnvelope,
        output: {
          applied: true,
          title: "Updated place Queue",
          target: { kind: "selection", item: { type: "place", id: queue } },
        },
      }),
    ];
    const projected = projection(entries);
    const change = textOf(projected[2]);
    expect(JSON.parse(change)).toEqual({
      output: {
        applied: true,
        title: "Updated place Queue",
        target: { kind: "selection", item: { type: "place", id: "804f" } },
      },
      netAfterChanges: JSON.parse(
        JSON.stringify(netWithDone)
          .replaceAll(queue, "804f")
          .replaceAll(serve, "622c")
          .replaceAll(done, "804f9"),
      ) as unknown,
    });
    // The note is the projection's without short IDs, at the same place.
    const withoutShortIds = withPetrinautVersionLoadNotes(
      createBrunchContextProjection(),
    )(entries);
    expect(projected[0]).toEqual(withoutShortIds[0]);
    expect(JSON.stringify(projected[0])).toContain(
      "Host note: The user loaded the version saved at 2026-10-27T10:00:00.000Z",
    );
  });

  test("leaves an entity's UUID in a graph read as it is, even where it shares an element's prefix", async () => {
    const { projection, startDelivery } = await mountHashAgent(historyWith());
    await startDelivery();
    const graphRead = toolResult("entities-1", brunchTools.hashQueryEntities, {
      brunchBrowserResult: true,
      output: `entity ${entityId}: Supplier`,
    });
    const projected = projection([
      userTurn,
      toolResult("read-1", "petrinaut_get_net", readEnvelope(net)),
      graphRead,
    ]);
    expect(textOf(projected[2])).toBe(`entity ${entityId}: Supplier`);
  });
});

describe("the HASH agent's Ledger tools and ledger_query_basis", () => {
  test("ledger_query_basis finds an element by its short ID, and offers the Petrinaut agent's schema", async () => {
    const { run, tool } = await mountHashAgent(historyWith());
    expect(
      await run(brunchTools.ledgerQueryBasis, {
        selector: { kind: "place", id: "804f" },
      }),
    ).toMatchObject({
      target: { id: queue, name: "Queue" },
      changes: [{ toolCallId: "rename-1" }],
    });
    const hashSchema = toJsonSchema(
      tool(brunchTools.ledgerQueryBasis).input as v.GenericSchema,
    );
    const { PetrinautAgent: renderPetrinautAgent } =
      await import("../petrinaut/agent.ts");
    mounted.tools.clear();
    renderPetrinautAgent({ id: "petrinaut" });
    const petrinautSchema = toJsonSchema(
      (mounted.tools.get(brunchTools.queryBasis) as MountedTool)
        .input as v.GenericSchema,
    );
    expect(hashSchema).toEqual(petrinautSchema);
    expect(JSON.stringify(hashSchema)).toContain("short ID");
  });

  test("ledger_commit records what a short ID resolved to, which the model's view of the receipt leaves out", async () => {
    const commitInput = {
      entries: [
        [
          "reflection/create",
          {
            text: "Customers wait in the queue until served.",
            netElements: [{ id: "804f" }],
          },
        ],
      ],
      endTurn: true,
    };
    const { run, projection } = await mountHashAgent(
      historyWith({
        type: "dynamic-tool",
        toolCallId: "commit-1",
        toolName: brunchTools.ledgerCommit,
        state: "input-available",
        input: commitInput,
      }),
    );
    const receipt = v.parse(
      ledgerAppendOutputSchema,
      await run(brunchTools.ledgerCommit, commitInput, "commit-1"),
    );
    expect(receipt).toMatchObject({
      status: "recorded",
      resolvedElementIds: { "804f": queue },
    });
    const [shown] = projection([
      toolResult("commit-1", brunchTools.ledgerCommit, receipt),
    ]);
    expect(textOf(shown)).not.toContain("resolvedElementIds");
    expect(textOf(shown)).not.toContain(queue);

    // The Ledger map renders no element addresses, short or stored.
    const { run: runAfter } = await mountHashAgent(
      historyWith({
        type: "dynamic-tool",
        toolCallId: "commit-1",
        toolName: brunchTools.ledgerCommit,
        state: "output-available",
        input: commitInput,
        output: receipt,
      }),
    );
    const map = await runAfter("ledger_query", {});
    expect(map).toMatchObject({ revision: 1, rejected: [] });
    expect(JSON.stringify(map)).not.toContain(queue);
    expect(JSON.stringify(map)).not.toContain("804f");
  });
});
