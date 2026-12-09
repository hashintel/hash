import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

import { toJsonSchema } from "@valibot/to-json-schema";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

/**
 * Everything the Petrinaut agent puts in front of the model in a
 * document-bound conversation, as digests: the system text, each mounted tool
 * with its description and input JSON Schema in mount order, the instructions,
 * and each skill's `SKILL.md` and resources. The committed file snapshot was
 * captured from the agent before the turn-shape setting existed, so with the
 * setting off the agent must reproduce it exactly.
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
}));

vi.mock("@flue/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@flue/runtime")>()),
  useContextProjection: () => {},
  useAgentStart: () => {},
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
      input as Parameters<typeof toJsonSchema>[0],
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

const fileDigests = async (name: keyof typeof skillFiles) =>
  Object.fromEntries(
    await Promise.all(
      skillFiles[name].map(async (path) => [
        path,
        digest(
          await readFile(
            new URL(`./skills/${name}/${path}`, import.meta.url),
            "utf8",
          ),
        ),
      ]),
    ),
  );

/** The model-facing surface of one render of the agent. */
const renderSurface = async () => {
  const { PetrinautAgent } = await import("./agent.ts");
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
      mounted.skills.map(async (skill) => ({
        name: skill.name,
        packaged: skill.packaged === true,
        files: await fileDigests(skill.name as keyof typeof skillFiles),
      })),
    ),
  };
};

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("BRUNCH_CHAT_MODEL", "");
  vi.stubEnv("BRUNCH_CHAT_THINKING", "");
  mounted.skills.length = 0;
  mounted.tools.length = 0;
  mounted.instructions.length = 0;
});
afterEach(() => vi.unstubAllEnvs());

test("the agent puts the captured model-facing surface in front of the model", async () => {
  await expect(
    `${JSON.stringify(await renderSurface(), null, 2)}\n`,
  ).toMatchFileSnapshot("./__snapshots__/model-surface.closing-commit.json");
});
