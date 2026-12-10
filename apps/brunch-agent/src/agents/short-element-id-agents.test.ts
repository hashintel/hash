/**
 * Both agents as they mount, with Flue's hooks captured, history read from a
 * recorded conversation and browser calls recorded instead of issued: how
 * each resolves the short element IDs its conversation assigned, and what it
 * refuses before a call is issued. No provider or browser is involved.
 */
import { toJsonSchema } from "@valibot/to-json-schema";
import * as v from "valibot";
import { beforeEach, describe, expect, test, vi } from "vitest";

import {
  brunchTools,
  elementIdPositionsOf,
  foldCommits,
  generatedArcId,
  hashProcessEditorId,
  ledgerAppendOutputSchema,
  draftPetrinautExperimentInputSchema,
  hashPetrinautTools,
  isHashPetrinautToolName,
  resolvesElementReferences,
} from "@hashintel/brunch-agent";
import { generateArcId, toPetrinautId } from "@hashintel/petrinaut-core";
import {
  petrinautAiTools,
  type PetrinautAiToolName,
} from "@hashintel/petrinaut-core/ai";

import { unmatchedAddressesNote } from "./shared/ledger-tools.ts";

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
  issued: [] as unknown[],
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
// Each agent reads its history through a Flue client of its own router.
vi.mock("@flue/sdk", () => ({
  createFlueClient: () => ({ history: async () => mounted.history }),
}));
// A call that reaches the browser is recorded, never issued.
vi.mock(
  "../shared/conversation/browser-call-rendezvous.ts",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("../shared/conversation/browser-call-rendezvous.ts")
    >()),
    issueBrowserCall: async (call: unknown) => {
      mounted.issued.push(call);
      return { output: { applied: true } };
    },
  }),
);
// Only the Flue build packages skills; these tests don't read them.
vi.mock("./petrinaut/skills/eliciting/SKILL.md", () => ({
  default: { name: "eliciting" },
}));
vi.mock("./petrinaut/skills/modelling/SKILL.md", () => ({
  default: { name: "modelling" },
}));
vi.mock("./petrinaut/skills/petrinaut/SKILL.md", () => ({
  default: { name: "petrinaut" },
}));
vi.mock("./hash/skills/eliciting/SKILL.md", () => ({
  default: { name: "eliciting" },
}));
vi.mock("./hash/skills/modelling/SKILL.md", () => ({
  default: { name: "modelling" },
}));
vi.mock("./hash/skills/petrinaut/SKILL.md", () => ({
  default: { name: "petrinaut" },
}));
vi.mock("./hash/skills/hash-graph/SKILL.md", () => ({
  default: { name: "hash-graph" },
}));

const queue = "804f5a1e-0000-4000-8000-000000000001";
const serve = "622c0d3a-0000-4000-8000-000000000002";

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

/** The queue's arc into Serve, as the document identifies it. */
const storedArc = generatedArcId({
  transitionId: serve,
  arcDirection: "input",
  placeId: queue,
});

/** What each agent names its tools. */
const agents = {
  petrinaut: {
    read: "readNetStructure",
    readInput: {},
    queryBasis: brunchTools.queryBasis,
    addPlace: "addPlace",
    addType: "addType",
    change: "updatePlace",
    editor: {},
  },
  hash: {
    read: "petrinaut_get_net",
    readInput: { editor_id: hashProcessEditorId, detail: "structure" },
    queryBasis: brunchTools.ledgerQueryBasis,
    addPlace: "petrinaut_create_place",
    addType: "petrinaut_create_type",
    change: "petrinaut_update_place",
    editor: { editor_id: hashProcessEditorId },
  },
} as const;
type AgentKind = keyof typeof agents;
const agentKinds = Object.keys(agents) as AgentKind[];

const readPart = (
  kind: AgentKind,
  definition: unknown,
  toolCallId = "read-1",
) => ({
  type: "dynamic-tool",
  toolCallId,
  toolName: agents[kind].read,
  state: "output-available",
  input: agents[kind].readInput,
  output: {
    brunchBrowserResult: true,
    output: { title: "Bank", definition },
    metadata: { documentRevision: { before: "r1" } },
  },
});

/** A conversation whose one response holds `parts`. */
const historyOf = (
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
        parts: [...parts],
      },
    ],
  }) as unknown as FlueConversationSnapshot;

const log = () => ({
  info: vi.fn<FlueLogger["info"]>(),
  warn: vi.fn<FlueLogger["warn"]>(),
  error: vi.fn<FlueLogger["error"]>(),
});
const step: ToolStep = { do: async (_name, fn) => await fn() };

/** Mounts one agent for one conversation, reading `history`. */
const mountAgent = async (
  kind: AgentKind,
  history: FlueConversationSnapshot,
) => {
  mounted.history = history;
  mounted.agentStart.length = 0;
  mounted.projections.length = 0;
  mounted.tools.clear();
  mounted.issued.length = 0;
  if (kind === "petrinaut") {
    const { PetrinautAgent: renderAgent } =
      await import("./petrinaut/agent.ts");
    renderAgent({ id: crypto.randomUUID() });
  } else {
    const { HashAgent: renderAgent } = await import("./hash/agent.ts");
    renderAgent({ id: crypto.randomUUID() });
  }
  const [projection] = mounted.projections as ContextProjection[];
  if (!projection) throw new Error("No context projection was mounted.");
  /** Runs a tool on a call as Flue does: its own validator judges the input first. */
  const run = async (name: string, written: unknown, toolCallId = "call") => {
    const tool = mounted.tools.get(name) as MountedTool | undefined;
    if (!tool) throw new Error(`${name} is not mounted.`);
    const validated = await (
      tool.input as {
        "~standard": {
          validate: (
            value: unknown,
          ) => Promise<{ value?: unknown; issues?: unknown }>;
        };
      }
    )["~standard"].validate(written);
    if (validated.issues) throw new Error(JSON.stringify(validated.issues));
    const result = await tool.run({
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
  return { projection, run, startDelivery };
};

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("BRUNCH_CHAT_MODEL", "claude-sonnet-4-6");
  vi.stubEnv("BRUNCH_CHAT_THINKING", "");
});

/** A commit's call part, before it settles. */
const commitPartFor = (addresses: readonly string[]) => ({
  type: "dynamic-tool",
  toolCallId: "commit-1",
  toolName: brunchTools.ledgerCommit,
  state: "input-available",
  input: {
    entries: [
      [
        "reflection/create",
        {
          text: "Customers wait in the queue until a clerk serves them.",
          netElements: addresses.map((id) => ({ id })),
        },
      ],
    ],
    endTurn: true,
  },
});

/**
 * Runs `ledger_commit` on the agent after a read of `net` and `parts`, then
 * folds the conversation with its receipt recorded.
 */
const commitOn = async (
  kind: AgentKind,
  addresses: readonly string[],
  parts: readonly Record<string, unknown>[] = [],
) => {
  const commitPart: Record<string, unknown> = commitPartFor(addresses);
  const history = historyOf(
    readPart(kind, net),
    ...parts,
    { type: "text", text: "The queue feeds the clerk." },
    commitPart,
  );
  const { run } = await mountAgent(kind, history);
  const receipt = v.parse(
    ledgerAppendOutputSchema,
    await run(brunchTools.ledgerCommit, commitPart.input, "commit-1"),
  );
  commitPart.state = "output-available";
  commitPart.output = receipt;
  const folded = foldCommits(history).state.reflections.flatMap(
    (reflection) => reflection.netElements ?? [],
  );
  return { receipt, folded };
};

describe.each(agentKinds)("the %s agent's arc addresses", (kind) => {
  test.each([
    {
      form: "both sides short",
      written: generateArcId({ inputId: "place:804f", outputId: "622c" }),
    },
    {
      form: "one side short and one full",
      written: generateArcId({ inputId: "place:804f", outputId: serve }),
    },
    { form: "both sides full", written: storedArc },
  ])(
    "ledger_commit folds an arc address with $form to the stored arc ID, with no note",
    async ({ written }) => {
      const { receipt, folded } = await commitOn(kind, [written]);
      expect(receipt).toMatchObject({ status: "recorded" });
      expect(receipt.status === "recorded" && (receipt.notes ?? [])).toEqual(
        [],
      );
      expect(folded).toEqual([{ id: storedArc }]);
      // A map records only what resolved: nothing for an address written whole.
      expect(
        receipt.status === "recorded" ? receipt.resolvedElementIds : null,
      ).toEqual(written === storedArc ? undefined : { [written]: storedArc });
    },
  );

  test("ledger_commit notes an arc address that names no arc", async () => {
    const written = generateArcId({ inputId: "place:804f", outputId: "dead" });
    const { receipt } = await commitOn(kind, [written]);
    expect(receipt.status === "recorded" && receipt.notes).toEqual([
      unmatchedAddressesNote([written]),
    ]);
  });

  test.each([
    generateArcId({ inputId: "place:804f", outputId: "622c" }),
    generateArcId({ inputId: "place:804f", outputId: serve }),
    storedArc,
  ])("query_basis finds an arc by the ID %s", async (written) => {
    const { run } = await mountAgent(kind, historyOf(readPart(kind, net)));
    expect(
      await run(agents[kind].queryBasis, {
        selector: { kind: "arc", id: written },
      }),
    ).toMatchObject({ disposition: "basis-absent", target: { id: storedArc } });
  });
});

/** A change's recorded result, whose read-back is `readBack`. */
const changePart = (
  kind: AgentKind,
  toolCallId: string,
  readBack: unknown,
) => ({
  type: "dynamic-tool",
  toolCallId,
  toolName: agents[kind].change,
  state: "output-available",
  input: { ...agents[kind].editor, placeId: queue, update: { name: "Queue" } },
  output: {
    brunchBrowserResult: true,
    output: { applied: true },
    metadata: { documentRevision: { before: "r1", after: "r2" }, readBack },
  },
});

const toolResultOf = (part: {
  readonly toolCallId: string;
  readonly toolName: string;
  readonly output: unknown;
}): ContextProjectionEntry => ({
  id: `result-${part.toolCallId}`,
  message: {
    role: "toolResult",
    toolCallId: part.toolCallId,
    toolName: part.toolName,
    isError: false,
    content: [{ type: "text", text: JSON.stringify(part.output) }],
  },
});

const textOf = (entry: ContextProjectionEntry | undefined): string =>
  entry?.message.role === "toolResult"
    ? entry.message.content
        .flatMap((part) => (part.type === "text" ? [part.text] : []))
        .join("")
    : "";

describe.each(agentKinds)(
  "the %s agent on recorded nets that lack a collection",
  (kind) => {
    const { types: _types, parameters: _parameters, ...lacking } = net;
    const { differentialEquations: _equations, ...lackingAll } = lacking;
    const parts = [
      changePart(kind, "change-empty", {}),
      changePart(kind, "change-list", ["not", "a", "net"]),
      readPart(kind, "not a net", "read-text"),
      readPart(kind, lackingAll, "read-lacking"),
    ];

    test("seeds, projects and resolves, giving the other elements their short IDs", async () => {
      // query_basis reads the latest net view itself, which here is complete.
      const { projection, run, startDelivery } = await mountAgent(
        kind,
        historyOf(...parts, readPart(kind, net, "read-complete")),
      );
      await startDelivery();
      const projected = projection(parts.map(toolResultOf));
      const shown = textOf(projected.at(-1));
      expect(shown).toContain('"id":"804f"');
      expect(shown).toContain('"id":"622c"');
      expect(shown).not.toContain(queue);
      expect(
        await run(agents[kind].queryBasis, {
          selector: { kind: "place", id: "804f" },
        }),
      ).toMatchObject({ target: { id: queue } });
    });
  },
);

describe.each(agentKinds)(
  "the %s agent on a recorded net with the older component key",
  (kind) => {
    const depot = "c0de0000-0000-4000-8000-000000000005";
    const dock = "d0c40000-0000-4000-8000-000000000006";
    const older = {
      ...net,
      subnets: [
        {
          id: depot,
          name: "Depot",
          places: [
            { id: dock, name: "Dock", colorId: null, dynamicsEnabled: false },
          ],
          transitions: [],
          types: [],
          parameters: [],
          differentialEquations: [],
        },
      ],
    };

    test("gives its components' elements short IDs, shown and resolved alike", async () => {
      const read = readPart(kind, older);
      const { projection, run, startDelivery } = await mountAgent(
        kind,
        historyOf(read),
      );
      await startDelivery();
      const shown = textOf(projection([toolResultOf(read)]).at(0));
      expect(shown).toContain('"id":"d0c4"');
      expect(shown).toContain('"id":"c0de"');
      expect(shown).not.toContain(dock);
      expect(
        await run(agents[kind].queryBasis, {
          selector: { kind: "place", id: "d0c4" },
        }),
      ).toMatchObject({ target: { id: dock } });
    });
  },
);

/** What the model is told a reference position takes. */
const referenceSentence =
  "An existing SDCPN entity's short ID: the first characters of its UUID, as tool results and net reads show it (at least 4, enough to be unique in the net). For an entity created in this same step, the ID you gave it.";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Each property of a JSON Schema document, at its path in the notation
 * `elementIdPositionsOf` writes, and every description found at each path.
 * A `$ref` into the document's own `$defs` is followed.
 */
const jsonSchemaPathsOf = (document: unknown) => {
  const properties: { readonly path: string; readonly name: string }[] = [];
  const descriptions = new Map<string, string[]>();
  const defs =
    isRecord(document) && isRecord(document.$defs) ? document.$defs : {};
  const visit = (
    node: unknown,
    path: string,
    following: ReadonlySet<string>,
  ) => {
    if (Array.isArray(node)) {
      for (const item of node) visit(item, path, following);
      return;
    }
    if (!isRecord(node)) return;
    if (typeof node.description === "string")
      descriptions.set(path, [
        ...(descriptions.get(path) ?? []),
        node.description,
      ]);
    if (typeof node.$ref === "string" && node.$ref.startsWith("#/$defs/")) {
      const name = node.$ref.slice("#/$defs/".length);
      if (!following.has(name))
        visit(defs[name], path, new Set([...following, name]));
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === "properties" && isRecord(value))
        for (const [name, property] of Object.entries(value)) {
          const at = path === "" ? name : `${path}.${name}`;
          properties.push({ path: at, name });
          visit(property, at, following);
        }
      else if (key === "items" || key === "prefixItems")
        visit(value, `${path}[]`, following);
      else if (key === "additionalProperties")
        visit(value, `${path}{}`, following);
      else if (key === "propertyNames") visit(value, `${path}{key}`, following);
      else if (key === "anyOf" || key === "oneOf" || key === "allOf")
        visit(value, path, following);
    }
  };
  visit(document, "", new Set());
  return { properties, descriptions };
};

/** Every tool an agent mounts, with the JSON Schema its model is shown. */
const mountedToolSchemas = async (kind: AgentKind) => {
  await mountAgent(kind, historyOf(readPart(kind, net)));
  return [...mounted.tools.values()].map((tool) => {
    const { name, input } = tool as MountedTool;
    const standard = (
      input as {
        "~standard": {
          jsonSchema?: { input: (options: { target: string }) => unknown };
        };
      }
    )["~standard"];
    return {
      name,
      jsonSchema: standard.jsonSchema
        ? standard.jsonSchema.input({ target: "draft-2020-12" })
        : toJsonSchema(input as v.GenericSchema),
    };
  });
};

/** The JSON Schema a tool whose positions the walk reads takes from its own schema, before any rewording. */
const unrewordedJsonSchemaOf = (name: string): unknown => {
  const schema = Object.hasOwn(petrinautAiTools, name)
    ? petrinautAiTools[name as PetrinautAiToolName].inputSchema
    : isHashPetrinautToolName(name)
      ? hashPetrinautTools[name].inputSchema
      : draftPetrinautExperimentInputSchema;
  return schema["~standard"].jsonSchema.input({ target: "draft-2020-12" });
};

describe.each(agentKinds)("the %s agent's model-facing schemas", (kind) => {
  test("tell the model to write a UUID at no reference position, and a short ID at no created position", async () => {
    let references = 0;
    let reworded = 0;
    const misdescribed: string[] = [];
    for (const { name, jsonSchema } of await mountedToolSchemas(kind)) {
      if (name === brunchTools.ledgerCommit || !resolvesElementReferences(name))
        continue;
      const { descriptions } = jsonSchemaPathsOf(jsonSchema);
      const petrinautDescriptions = jsonSchemaPathsOf(
        unrewordedJsonSchemaOf(name),
      ).descriptions;
      for (const { path, role } of elementIdPositionsOf(name)) {
        const shown = descriptions.get(path) ?? [];
        const before = petrinautDescriptions.get(path) ?? [];
        const problem =
          role === "created"
            ? shown.includes(referenceSentence)
              ? "shows the reference sentence"
              : undefined
            : // The reference sentence names the UUID only as what a short
              // ID is the start of.
              shown.some(
                  (text) => text !== referenceSentence && /uuid/iu.test(text),
                )
              ? "tells the model to write a UUID"
              : shown.includes(referenceSentence) &&
                  !before.some((text) => /uuid/iu.test(text))
                ? "shows the reference sentence where Petrinaut mentioned no UUID"
                : undefined;
        if (problem) misdescribed.push(`${name} ${path} (${role}) ${problem}`);
        if (role === "reference") references += 1;
        if (role === "reference" && shown.includes(referenceSentence))
          reworded += 1;
      }
    }
    expect(misdescribed).toEqual([]);
    expect(references).toBeGreaterThan(100);
    expect(reworded).toBeGreaterThan(0);
  });

  test("leave the experiment draft's schema as its own, since none of its ID positions mentions a UUID", async () => {
    if (kind !== "petrinaut") return;
    const draft = (await mountedToolSchemas(kind)).find(
      ({ name }) => name === brunchTools.draftPetrinautExperiment,
    );
    expect(draft?.jsonSchema).toEqual(
      unrewordedJsonSchemaOf(brunchTools.draftPetrinautExperiment),
    );
  });
});

/**
 * Properties named as IDs that the walk does not read, by tool and path, each
 * with why: element IDs another reader resolves, and IDs of things that are
 * not net elements.
 */
const notReadByTheWalk: Readonly<Record<string, string>> = {
  "ledger_commit entries[][].netElements[].id":
    "A reflection's address: resolved through storedElementIdOf by resolveElementReferences, arc addresses included.",
  ...Object.fromEntries(
    [brunchTools.queryBasis, brunchTools.ledgerQueryBasis].flatMap((tool) =>
      ["id", "transitionId", "placeId"].map((field) => [
        `${tool} selector.${field}`,
        "The basis query's selector: resolved through storedElementIdOf when the tool runs.",
      ]),
    ),
  ),
  "hash_query_entities webIds": "HASH webs, not net elements.",
  "hash_query_entities entityIds": "HASH entities, not net elements.",
  "hash_query_entity_types entityTypeIds":
    "HASH entity types, not net elements.",
  "hash_query_entity_types webIds": "HASH webs, not net elements.",
  "app_save_net documentId":
    "The HASH document Save writes, which the description names: not a net element.",
};

describe.each(agentKinds)("the %s agent's ID-named fields", (kind) => {
  test("are each a position the walk reads, or listed as no element ID", async () => {
    const unread: string[] = [];
    for (const { name, jsonSchema } of await mountedToolSchemas(kind)) {
      const positions = new Set(
        resolvesElementReferences(name) && name !== brunchTools.ledgerCommit
          ? elementIdPositionsOf(name).map(({ path }) => path)
          : [],
      );
      for (const { path, name: property } of jsonSchemaPathsOf(jsonSchema)
        .properties)
        if (
          /^id$|Ids?$/u.test(property) &&
          !positions.has(path) &&
          !positions.has(`${path}[]`) &&
          !Object.hasOwn(notReadByTheWalk, `${name} ${path}`)
        )
          unread.push(`${name} ${path}`);
    }
    expect([...new Set(unread)]).toEqual([]);
  });
});

/** A place create's input on the agent, giving the place `id`. */
const placeCreate = (kind: AgentKind, id: string) => ({
  ...agents[kind].editor,
  id,
  name: "Other",
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
});

/** A type create's input on the agent, giving its one element `elementId`. */
const typeCreate = (kind: AgentKind, elementId: string) => ({
  ...agents[kind].editor,
  id: "parcel",
  name: "Parcel",
  iconSlug: "circle",
  displayColor: "#000000",
  elements: [{ elementId, name: "weight", type: "real" }],
});

/**
 * Runs a change on the agent after a read of `net` its projection has shown,
 * with the call in history as Flue records it before it runs.
 */
const issue = async (kind: AgentKind, toolName: string, input: unknown) => {
  const read = readPart(kind, net);
  const { projection, run } = await mountAgent(
    kind,
    historyOf(read, {
      type: "dynamic-tool",
      toolCallId: "call",
      toolName,
      state: "input-available",
      input,
    }),
  );
  projection([toolResultOf(read)]);
  return await run(toolName, input);
};

describe.each(agentKinds)("the %s agent's created-ID refusals", (kind) => {
  test("refuses an element's short ID after the element was removed, saying so", async () => {
    const { run } = await mountAgent(
      kind,
      historyOf(
        readPart(kind, net),
        changePart(kind, "remove-queue", { ...net, places: [] }),
      ),
    );
    await expect(
      run(agents[kind].addPlace, placeCreate(kind, "804f")),
    ).rejects.toThrow(
      "The ID 804f was the short ID of an element since removed. Give the new element an ID of its own.",
    );
    expect(mounted.issued).toEqual([]);
  });

  test("keeps the refusal for an element still in the net as it was", async () => {
    const { run } = await mountAgent(kind, historyOf(readPart(kind, net)));
    await expect(
      run(agents[kind].addPlace, placeCreate(kind, "804f")),
    ).rejects.toThrow(
      'The ID 804f is already held by the place "Queue". Give the new element an ID of its own.',
    );
  });

  const readsAsShortId = (id: string) =>
    `The ID ${id} reads as a short ID, which only existing elements have. Give the new element an ID that is not only hex digits, such as a descriptive name.`;

  test.each(["beef", "1001", "804f0a00-1"])(
    "refuses %s, which reads as a short ID, as a create's own ID and as a nested part's, issuing nothing",
    async (id) => {
      const { run } = await mountAgent(kind, historyOf(readPart(kind, net)));
      await expect(
        run(agents[kind].addPlace, placeCreate(kind, id)),
      ).rejects.toThrow(readsAsShortId(id));
      await expect(
        run(agents[kind].addType, typeCreate(kind, id)),
      ).rejects.toThrow(readsAsShortId(id));
      expect(mounted.issued).toEqual([]);
    },
  );

  test.each([
    "place-intake",
    "p1",
    "abc",
    "beef-valve",
    "a1b2c3d4-0000-4000-8000-000000000009",
  ])("issues a create with the ID %s", async (id) => {
    await issue(kind, agents[kind].addType, typeCreate(kind, id));
    expect(mounted.issued).toHaveLength(1);
  });

  test("passes a reference written as an unassigned hex string as written", async () => {
    await issue(kind, agents[kind].addPlace, {
      ...placeCreate(kind, "intake"),
      colorId: "beef",
    });
    expect(mounted.issued).toMatchObject([
      { canonicalInput: { colorId: toPetrinautId("beef") } },
    ]);
  });
});

describe.each(agentKinds)(
  "the %s agent's receipt note on elements a call of the same response creates",
  (kind) => {
    const creating = (settled: Record<string, unknown>) => ({
      type: "dynamic-tool",
      toolCallId: "add-counter",
      toolName: agents[kind].addPlace,
      input: placeCreate(kind, "counter"),
      ...settled,
    });

    test("exempts an address a create still in flight names", async () => {
      const { receipt } = await commitOn(
        kind,
        ["counter"],
        [creating({ state: "input-available" })],
      );
      expect(receipt.status === "recorded" && (receipt.notes ?? [])).toEqual(
        [],
      );
    });

    test.each([
      {
        settled: "failed",
        part: { state: "output-error", errorText: "Not started." },
      },
      {
        settled: "refused",
        part: {
          state: "output-available",
          output: {
            brunchBrowserResult: true,
            output: { applied: false, reason: "The ID is taken." },
          },
        },
      },
    ])(
      "notes an address only a create that $settled names",
      async ({ part }) => {
        const { receipt } = await commitOn(kind, ["counter"], [creating(part)]);
        expect(receipt.status === "recorded" && receipt.notes).toEqual([
          unmatchedAddressesNote(["counter"]),
        ]);
      },
    );
  },
);
