import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));
const agents = "apps/brunch-agent/src/agents";
const library = "libs/@hashintel/brunch-agent";
const hashGuidance = `${library}/src/server/guidance/hash`;
const filesWithin = async (directory: string): Promise<string[]> => {
  const entries = await readdir(directory, { withFileTypes: true });
  return (
    await Promise.all(
      entries.map(async (entry) => {
        // Local-only scratch (gitignored `**/_scratch/`) must not move the fingerprint.
        if (entry.isDirectory())
          return entry.name === "_scratch"
            ? []
            : filesWithin(join(directory, entry.name));
        return [join(directory, entry.name)];
      }),
    )
  ).flat();
};

/** The sources that make up one Brunch agent's guidance, from the repository root. */
export interface GuidanceSources {
  readonly files: readonly string[];
  readonly directories: readonly string[];
}

/** Whole folders, so a new module is covered without being named here. */
const sharedGuidance = {
  files: [`${library}/src/contracts/constants.ts`, "yarn.lock"],
  directories: [
    "apps/brunch-agent/src/agents/shared",
    "apps/brunch-agent/src/shared",
    `${library}/src/contracts/conversation`,
    `${library}/src/contracts/hosts/petrinaut`,
    // Petrinaut's own tool descriptions and schemas. `yarn.lock` holds no
    // fingerprint of a workspace package's source.
    "libs/@hashintel/petrinaut-core/src",
  ],
};

/** The Petrinaut website's agent. */
export const petrinautAgentGuidance: GuidanceSources = {
  files: [
    `${agents}/petrinaut/agent.ts`,
    `${agents}/petrinaut/guidance.ts`,
    // What it shares with the HASH agent, and the module that reads it.
    `${hashGuidance}.ts`,
    `${hashGuidance}/skills/eliciting/SKILL.md`,
    `${hashGuidance}/skills/modelling/references/checks.md`,
    `${hashGuidance}/skills/modelling/references/mapping.md`,
    `${hashGuidance}/skills/petrinaut/references/expressions.md`,
    ...sharedGuidance.files,
  ],
  directories: [
    `${agents}/petrinaut/prompts`,
    `${agents}/petrinaut/skills`,
    ...sharedGuidance.directories,
  ],
};

/** The HASH app's agent, its tools included. */
export const hashAgentGuidance: GuidanceSources = {
  files: [
    `${agents}/hash/agent.ts`,
    `${agents}/hash/guidance.ts`,
    // The library reads and trims the prompt it packages beside it.
    `${hashGuidance}.ts`,
    ...sharedGuidance.files,
  ],
  directories: [
    // Its prompt and skills live in the library, which other HASH hosts read too.
    hashGuidance,
    `${agents}/hash/tools`,
    `${agents}/hash/petrinaut`,
    // Its tool descriptions, and its meaning of `evidenced` in the Ledger's schema.
    `${library}/src/contracts/hosts/hash`,
    ...sharedGuidance.directories,
  ],
};

/** Source fingerprint for reproduction and drift detection, not an inference result. */
export const guidanceManifest = async (sources: GuidanceSources) => {
  const paths = [
    ...sources.files,
    ...(
      await Promise.all(
        sources.directories.map(async (directory) =>
          (await filesWithin(join(repoRoot, directory))).map((path) =>
            relative(repoRoot, path),
          ),
        ),
      )
    ).flat(),
  ];
  const files = await Promise.all(
    paths.sort().map(async (path) => ({
      path,
      sha256: createHash("sha256")
        .update(await readFile(join(repoRoot, path)))
        .digest("hex"),
    })),
  );
  return {
    sha256: createHash("sha256").update(JSON.stringify(files)).digest("hex"),
    files,
  };
};

/** A run cannot silently resume against different guidance. */
export const verifyGuidanceResume = async (
  retained: unknown,
  sources: GuidanceSources,
) => {
  if (
    typeof retained !== "object" ||
    retained === null ||
    !("sha256" in retained)
  )
    throw new Error("This run has no guidance manifest; start a fresh run.");
  const current = await guidanceManifest(sources);
  if (current.sha256 !== retained.sha256)
    throw new Error(
      "Guidance changed since this run; restore its sources before resuming, or start a fresh run.",
    );
  return current;
};
