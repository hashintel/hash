import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

import { toJsonSchema } from "@valibot/to-json-schema";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { netChangeToolNames } from "@hashintel/brunch-agent";

import type { ContextProjection } from "@flue/runtime";

/**
 * Everything the Petrinaut agent puts in front of the model in a
 * document-bound conversation, as digests: the system text, each mounted tool
 * with its description and input JSON Schema in mount order, the instructions,
 * and each skill's `SKILL.md` and resources. The committed file snapshot was
 * captured from the agent before the turn-shape setting existed, so with the
 * setting off the agent must reproduce it exactly. With it on, the surface is
 * captured beside it, and its shape is checked here.
 */

type MountedSkill = { readonly name: string } & Record<string, unknown>;
type MountedTool = {
  readonly name: string;
  readonly description: string;
  readonly input?: unknown;
};

const mounted = vi.hoisted(() => ({
  skills: [] as MountedSkill[],
  tools: [] as MountedTool[],
  instructions: [] as string[],
  starts: [] as unknown[],
  finishes: [] as unknown[],
  projections: [] as ContextProjection[],
}));

vi.mock("@flue/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@flue/runtime")>()),
  useContextProjection: (projection: ContextProjection) =>
    mounted.projections.push(projection),
  useAgentStart: (run: unknown) => mounted.starts.push(run),
  useAgentFinish: (run: unknown) => mounted.finishes.push(run),
  useInitialData: () => ({
    binding: { conversationId: "conversation", documentId: "document" },
  }),
  useDelivery: () => ({ kind: "user", body: "Four agents" }),
  useInstruction: (instruction: string) =>
    mounted.instructions.push(instruction),
  useModel: () => {},
  usePersistentState: (_key: string, initialValue: unknown) => [
    initialValue,
    () => {},
  ],
  useSkill: (skill: MountedSkill) => mounted.skills.push(skill),
  useTool: (tool: MountedTool) => mounted.tools.push(tool),
}));
// Only the Flue build packages skills; each import stands in as its name, so
// a mounted skill that is the import itself is the packaged file unchanged.
vi.mock("./skills/eliciting/SKILL.md", () => ({
  default: { name: "eliciting", packaged: true },
}));
vi.mock("./skills/modelling/SKILL.md", () => ({
  default: { name: "modelling", packaged: true },
}));
vi.mock("./skills/petrinaut/SKILL.md", () => ({
  default: { name: "petrinaut", packaged: true },
}));

const digest = (value: unknown) =>
  createHash("sha256")
    .update(typeof value === "string" ? value : JSON.stringify(value))
    .digest("hex")
    .slice(0, 16);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/** The input JSON Schema as Flue sends it to the provider. */
const inputJsonSchema = (input: unknown): unknown => {
  if (input === undefined) return undefined;
  if (!isRecord(input)) throw new Error("A tool input is not a schema.");
  const standard = input["~standard"];
  if (isRecord(standard) && standard.vendor === "valibot") {
    const { $schema: _schema, ...jsonSchema } = toJsonSchema(
      input as unknown as Parameters<typeof toJsonSchema>[0],
      { errorMode: "ignore" },
    );
    return jsonSchema;
  }
  if (
    isRecord(standard) &&
    isRecord(standard.jsonSchema) &&
    typeof standard.jsonSchema.input === "function"
  )
    return (
      standard.jsonSchema.input as (options: { target: string }) => unknown
    )({ target: "draft-2020-12" });
  throw new Error("A tool input exports no JSON Schema.");
};

const skillFiles = {
  eliciting: ["SKILL.md"],
  modelling: [
    "SKILL.md",
    "references/checks.md",
    "references/experiment-configuration.md",
    "references/mapping.md",
  ],
  petrinaut: [
    "SKILL.md",
    "references/docs.md",
    "references/examples.md",
    "references/experiments.md",
  ],
} as const;

const fileDigests = async (
  name: keyof typeof skillFiles,
): Promise<Record<string, string>> =>
  Object.fromEntries(
    await Promise.all(
      skillFiles[name].map(
        async (path) =>
          [
            path,
            digest(
              await readFile(
                new URL(`./skills/${name}/${path}`, import.meta.url),
                "utf8",
              ),
            ),
          ] as const,
      ),
    ),
  );

/** The model-facing surface of one render of the agent. */
const renderSurface = async () => {
  const { PetrinautAgent } = await import("./agent.ts");
  // Flue agents are functions named as components.
  // eslint-disable-next-line new-cap
  const system = PetrinautAgent({ id: "surface" });
  return {
    system: digest(system),
    instructions: mounted.instructions.map(digest),
    tools: mounted.tools.map(({ name, description, input }) => ({
      name,
      description: digest(description),
      input: digest(inputJsonSchema(input) ?? null),
    })),
    skills: await Promise.all(
      mounted.skills.map(async (skill) =>
        skill.packaged === true
          ? {
              name: skill.name,
              packaged: true,
              files: await fileDigests(skill.name as keyof typeof skillFiles),
            }
          : {
              name: skill.name,
              packaged: false,
              instructions: digest(skill.instructions),
              files: Object.fromEntries(
                Object.entries(isRecord(skill.files) ? skill.files : {}).map(
                  ([path, content]) => [path, digest(content)],
                ),
              ),
            },
      ),
    ),
  };
};

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("BRUNCH_CHAT_MODEL", "");
  vi.stubEnv("BRUNCH_CHAT_THINKING", "");
  vi.stubEnv("BRUNCH_TURN_SHAPE", "");
  mounted.skills.length = 0;
  mounted.tools.length = 0;
  mounted.instructions.length = 0;
  mounted.starts.length = 0;
  mounted.finishes.length = 0;
  mounted.projections.length = 0;
});
afterEach(() => vi.unstubAllEnvs());

test.each(["", "closing-commit"])(
  "with the turn shape set to %j, the agent puts the captured model-facing surface in front of the model",
  async (turnShape) => {
    vi.stubEnv("BRUNCH_TURN_SHAPE", turnShape);
    await expect(
      `${JSON.stringify(await renderSurface(), null, 2)}\n`,
    ).toMatchFileSnapshot("./__snapshots__/model-surface.closing-commit.json");
  },
);

test("a three-move turn swaps the net-change tools for net_change in their place, and only the turn's passages change", async () => {
  const closing = await renderSurface();
  vi.resetModules();
  mounted.skills.length = 0;
  mounted.tools.length = 0;
  mounted.instructions.length = 0;
  vi.stubEnv("BRUNCH_TURN_SHAPE", "three-move");
  const threeMove = await renderSurface();
  await expect(`${JSON.stringify(threeMove, null, 2)}\n`).toMatchFileSnapshot(
    "./__snapshots__/model-surface.three-move.json",
  );

  const changeNames: ReadonlySet<string> = new Set(netChangeToolNames);
  const first = closing.tools.findIndex(({ name }) => changeNames.has(name));
  const kept = closing.tools.filter(({ name }) => !changeNames.has(name));
  const byName = (name: string) =>
    kept.find((tool) => tool.name === name) ?? { name };
  expect(threeMove.tools.map(({ name }) => name)).toEqual([
    ...kept.slice(0, first).map(({ name }) => name),
    "net_change",
    ...kept.slice(first).map(({ name }) => name),
  ]);
  // Every other tool reads as it did, but ledger_commit's text.
  expect(
    threeMove.tools.filter(
      ({ name }) => name !== "net_change" && name !== "ledger_commit",
    ),
  ).toEqual(
    kept
      .filter(({ name }) => name !== "ledger_commit")
      .map(({ name }) => byName(name)),
  );
  const commit = (surface: typeof closing) =>
    surface.tools.find(({ name }) => name === "ledger_commit");
  expect(commit(threeMove)?.description).not.toBe(commit(closing)?.description);
  expect(commit(threeMove)?.input).not.toBe(commit(closing)?.input);
  expect(threeMove.system).not.toBe(closing.system);
  expect(threeMove.instructions).toEqual(closing.instructions);
  expect(
    threeMove.skills.map(({ name, packaged }) => ({ name, packaged })),
  ).toEqual([
    { name: "eliciting", packaged: true },
    { name: "modelling", packaged: false },
    { name: "petrinaut", packaged: false },
  ]);
  // The variant skills carry their packaged resources unchanged.
  for (const skill of threeMove.skills.slice(1))
    expect(skill.files).toEqual(
      Object.fromEntries(
        Object.entries(
          closing.skills.find(({ name }) => name === skill.name)?.files ?? {},
        ).filter(([path]) => path !== "SKILL.md"),
      ),
    );
});

test.each(["", "closing-commit"])(
  "with the turn shape set to %j, the agent loads though a source passage the three-move texts replace has changed",
  async (turnShape) => {
    vi.doMock("./skills/modelling/SKILL.md?raw", () => ({
      default: "---\nname: modelling\ndescription: Reworded.\n---\nReworded.",
    }));
    vi.stubEnv("BRUNCH_TURN_SHAPE", turnShape);
    try {
      await expect(renderSurface()).resolves.toMatchObject({
        skills: [
          { name: "eliciting", packaged: true },
          { name: "modelling", packaged: true },
          { name: "petrinaut", packaged: true },
        ],
      });
    } finally {
      vi.doUnmock("./skills/modelling/SKILL.md?raw");
    }
  },
);

test("with a three-move turn, a source passage the three-move texts replace that has changed stops the agent loading", async () => {
  vi.doMock("./skills/modelling/SKILL.md?raw", () => ({
    default: "---\nname: modelling\ndescription: Reworded.\n---\nReworded.",
  }));
  vi.stubEnv("BRUNCH_TURN_SHAPE", "three-move");
  try {
    await expect(renderSurface()).rejects.toThrow(
      "The modelling skill should hold its passage once, but holds it 0 times.",
    );
  } finally {
    vi.doUnmock("./skills/modelling/SKILL.md?raw");
  }
});

const userEntry = {
  id: "user-1",
  message: { role: "user", content: "Four agents", timestamp: 0 },
} as const;

// The kept words declare one start hook whatever the shape; a three-move
// turn adds a start and a finish hook that read history for the Ledger view.
test.each([
  ["", 1, 0],
  ["closing-commit", 1, 0],
  ["three-move", 2, 1],
])(
  "with the turn shape set to %j, the agent declares %i start and %i finish hook(s), and a user message carries no block before one has run",
  async (turnShape, starts, finishes) => {
    vi.stubEnv("BRUNCH_TURN_SHAPE", turnShape);
    await renderSurface();
    expect(mounted.starts).toHaveLength(starts);
    expect(mounted.finishes).toHaveLength(finishes);
    const [projection] = mounted.projections;
    expect(projection?.([userEntry])).toEqual([userEntry]);
  },
);

/** Every text one render of the agent puts in front of the model, by where it is. */
const renderTexts = async (): Promise<{
  readonly toolNames: readonly string[];
  readonly texts: ReadonlyMap<string, string>;
}> => {
  const { PetrinautAgent } = await import("./agent.ts");
  // Flue agents are functions named as components.
  // eslint-disable-next-line new-cap
  const system = PetrinautAgent({ id: "surface" });
  const texts = new Map<string, string>([
    ["system", typeof system === "string" ? system : JSON.stringify(system)],
  ]);
  for (const [index, instruction] of mounted.instructions.entries())
    texts.set(`instruction ${index}`, instruction);
  for (const { name, description, input } of mounted.tools) {
    texts.set(`${name} description`, description);
    texts.set(`${name} input`, JSON.stringify(inputJsonSchema(input) ?? null));
  }
  const skillTexts = await Promise.all(
    mounted.skills.map(async (skill): Promise<(readonly [string, string])[]> =>
      skill.packaged === true
        ? Promise.all(
            skillFiles[skill.name as keyof typeof skillFiles].map(
              async (path) =>
                [
                  `${skill.name} skill ${path}`,
                  await readFile(
                    new URL(`./skills/${skill.name}/${path}`, import.meta.url),
                    "utf8",
                  ),
                ] as const,
            ),
          )
        : [
            [`${skill.name} skill SKILL.md`, String(skill.instructions)],
            ...Object.entries(isRecord(skill.files) ? skill.files : {}).map(
              ([path, content]) =>
                [`${skill.name} skill ${path}`, String(content)] as const,
            ),
          ],
    ),
  );
  for (const [where, text] of skillTexts.flat()) texts.set(where, text);
  return { toolNames: mounted.tools.map(({ name }) => name), texts };
};

const escapeRegExp = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

/** Where a text names `name` as a tool to call: "the X tool", "call X", "X calls". */
const namesAsTool = (text: string, name: string): string[] => {
  const quoted = `\`?${escapeRegExp(name)}\`?`;
  const pattern = new RegExp(
    `(?:\\bcalls?\\s+(?:the\\s+)?${quoted}|${quoted}\\s+(?:tool|calls?)\\b)`,
    "gu",
  );
  return [...text.matchAll(pattern)].map(([match]) => match);
};

test("with a three-move turn, no text the model reads names as a tool one it does not have", async () => {
  const closing = await renderTexts();
  vi.resetModules();
  mounted.skills.length = 0;
  mounted.tools.length = 0;
  mounted.instructions.length = 0;
  vi.stubEnv("BRUNCH_TURN_SHAPE", "three-move");
  const threeMove = await renderTexts();

  const absent = closing.toolNames.filter(
    (name) => !threeMove.toolNames.includes(name),
  );
  expect(absent.length).toBeGreaterThan(0);
  const named = [...threeMove.texts].flatMap(([where, text]) =>
    absent.flatMap((name) =>
      namesAsTool(text, name).map((match) => `${where}: ${match}`),
    ),
  );
  expect(named).toEqual([]);
});
