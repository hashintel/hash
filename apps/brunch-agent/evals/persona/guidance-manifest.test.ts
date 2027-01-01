import { readFile } from "node:fs/promises";

import { afterEach, expect, test, vi } from "vitest";

import {
  guidanceManifest,
  hashAgentGuidance,
  petrinautAgentGuidance,
  verifyGuidanceResume,
} from "./guidance-manifest.ts";

vi.mock("node:fs/promises", async (importOriginal) => {
  const original = await importOriginal<typeof import("node:fs/promises")>();
  return { ...original, readFile: vi.fn<typeof readFile>(original.readFile) };
});
const readUnchanged = vi.mocked(readFile).getMockImplementation();
afterEach(() => {
  if (readUnchanged) vi.mocked(readFile).mockImplementation(readUnchanged);
});

/** From here on, the file at `path` reads as if its source had changed. */
const changeSource = (path: string) =>
  vi
    .mocked(readFile)
    .mockImplementation(async (file) =>
      typeof file === "string" && file.endsWith(`/${path}`)
        ? "changed"
        : (readUnchanged?.(file) ?? ""),
    );

test("the manifest fingerprints the agent's guidance and Ledger, and a changed source refuses resume", async () => {
  const manifest = await guidanceManifest(petrinautAgentGuidance);
  const paths = manifest.files.map(({ path }) => path);
  expect(paths).toEqual(
    expect.arrayContaining([
      "apps/brunch-agent/src/agents/petrinaut/agent.ts",
      "apps/brunch-agent/src/agents/petrinaut/prompts/system.md",
      "libs/@hashintel/brunch-agent/src/contracts/conversation/ledger/commits.ts",
      "yarn.lock",
    ]),
  );
  await expect(
    verifyGuidanceResume(manifest, petrinautAgentGuidance),
  ).resolves.toEqual(manifest);
  await expect(
    verifyGuidanceResume(
      { ...manifest, sha256: "changed" },
      petrinautAgentGuidance,
    ),
  ).rejects.toThrow(/changed/);
  await expect(
    verifyGuidanceResume(undefined, petrinautAgentGuidance),
  ).rejects.toThrow(/no guidance manifest/);
});

test("the HASH agent's manifest fingerprints its own guidance and tools", async () => {
  const paths = (await guidanceManifest(hashAgentGuidance)).files.map(
    ({ path }) => path,
  );
  expect(paths).toEqual(
    expect.arrayContaining([
      "apps/brunch-agent/src/agents/hash/agent.ts",
      "apps/brunch-agent/src/agents/hash/tools/hash-graph-reads.ts",
      "libs/@hashintel/brunch-agent/src/server/guidance/hash.ts",
      "libs/@hashintel/brunch-agent/src/server/guidance/hash/prompts/system.md",
      ...["eliciting", "modelling", "petrinaut", "hash-graph"].map(
        (skill) =>
          `libs/@hashintel/brunch-agent/src/server/guidance/hash/skills/${skill}/SKILL.md`,
      ),
      // Every reference the HASH skills ship, named once so a dropped one fails.
      ...[
        "modelling/references/checks.md",
        "modelling/references/experiment-configuration.md",
        "modelling/references/mapping.md",
        "petrinaut/references/docs.md",
        "petrinaut/references/examples.md",
        "petrinaut/references/experiments.md",
        "petrinaut/references/expressions.md",
      ].map(
        (reference) =>
          `libs/@hashintel/brunch-agent/src/server/guidance/hash/skills/${reference}`,
      ),
    ]),
  );
  expect(paths).not.toContain(
    "apps/brunch-agent/src/agents/petrinaut/agent.ts",
  );
  expect(paths).not.toContain(
    "apps/brunch-agent/src/agents/petrinaut/prompts/system.md",
  );
});

test("both agents' manifests fingerprint the basis query's library rules", async () => {
  const manifests = await Promise.all(
    [petrinautAgentGuidance, hashAgentGuidance].map(guidanceManifest),
  );
  for (const manifest of manifests) {
    expect(manifest.files.map(({ path }) => path)).toEqual(
      expect.arrayContaining([
        "apps/brunch-agent/src/agents/shared/query-basis.ts",
        "libs/@hashintel/brunch-agent/src/contracts/hosts/petrinaut/basis.ts",
        "libs/@hashintel/brunch-agent/src/contracts/hosts/petrinaut/basis/query-basis.ts",
        "libs/@hashintel/brunch-agent/src/contracts/hosts/petrinaut/basis/net-view.ts",
      ]),
    );
  }
});

test("of the HASH agent's guidance, the Petrinaut agent's manifest holds only the files it shares", async () => {
  const paths = (await guidanceManifest(petrinautAgentGuidance)).files.map(
    ({ path }) => path,
  );
  expect(
    paths.filter(
      (path) =>
        path.startsWith("apps/brunch-agent/src/agents/hash/") ||
        path.startsWith("libs/@hashintel/brunch-agent/src/server/guidance/"),
    ),
  ).toEqual([
    "libs/@hashintel/brunch-agent/src/server/guidance/hash.ts",
    "libs/@hashintel/brunch-agent/src/server/guidance/hash/skills/eliciting/SKILL.md",
    "libs/@hashintel/brunch-agent/src/server/guidance/hash/skills/modelling/references/checks.md",
    "libs/@hashintel/brunch-agent/src/server/guidance/hash/skills/modelling/references/mapping.md",
    "libs/@hashintel/brunch-agent/src/server/guidance/hash/skills/petrinaut/references/expressions.md",
  ]);
});

const contracts = "libs/@hashintel/brunch-agent/src/contracts/hosts";
test.each([
  {
    path: `${contracts}/petrinaut/recorded-net-changes.ts`,
    readBy: ["petrinaut", "hash"],
  },
  {
    path: `${contracts}/petrinaut/selection.ts`,
    readBy: ["petrinaut", "hash"],
  },
  {
    path: "libs/@hashintel/brunch-agent/src/server/guidance/hash.ts",
    readBy: ["petrinaut", "hash"],
  },
  {
    path: `${contracts}/petrinaut/draft-experiment.ts`,
    readBy: ["petrinaut", "hash"],
  },
  {
    path: "libs/@hashintel/brunch-agent/src/contracts/conversation/offer-answers.ts",
    readBy: ["petrinaut", "hash"],
  },
  {
    path: "libs/@hashintel/brunch-agent/src/contracts/constants.ts",
    readBy: ["petrinaut", "hash"],
  },
  {
    path: "apps/brunch-agent/src/shared/context-projection.ts",
    readBy: ["petrinaut", "hash"],
  },
  {
    path: "libs/@hashintel/petrinaut-core/src/ai.ts",
    readBy: ["petrinaut", "hash"],
  },
  {
    path: `${contracts}/hash/evidenced-description.ts`,
    readBy: ["petrinaut", "hash"],
  },
  {
    path: `${contracts}/hash/graph-reads-for-model.ts`,
    readBy: ["petrinaut", "hash"],
  },
  {
    path: `${contracts}/hash/petrinaut-tools.ts`,
    readBy: ["petrinaut", "hash"],
  },
  {
    path: "libs/@hashintel/brunch-agent/src/client/flue/submitted-user-message.ts",
    readBy: ["petrinaut", "hash"],
  },
  {
    path: "libs/@hashintel/brunch-agent/src/client/ui/panel/use-brunch-assistant/interview-replies.ts",
    readBy: ["petrinaut", "hash"],
  },
  {
    path: "apps/brunch-agent/src/server/trailing-net-block.ts",
    readBy: ["petrinaut", "hash"],
  },
  {
    path: "apps/brunch-agent/src/server/short-ids.ts",
    readBy: ["petrinaut", "hash"],
  },
  { path: "apps/brunch-agent/src/app.ts", readBy: ["petrinaut", "hash"] },
  {
    path: "apps/brunch-agent/src/agents/index.ts",
    readBy: ["petrinaut", "hash"],
  },
  {
    path: "apps/brunch-agent/src/agents/hash/tools/hash-graph-reads.ts",
    readBy: ["hash"],
  },
  {
    path: "apps/brunch-agent/src/agents/petrinaut/prompts/system.md",
    readBy: ["petrinaut"],
  },
])(
  "changing $path changes the fingerprint of $readBy",
  async ({ path, readBy }) => {
    const agents = {
      petrinaut: petrinautAgentGuidance,
      hash: hashAgentGuidance,
    };
    const fingerprints = async () => ({
      petrinaut: (await guidanceManifest(agents.petrinaut)).sha256,
      hash: (await guidanceManifest(agents.hash)).sha256,
    });
    const before = await fingerprints();
    changeSource(path);
    const after = await fingerprints();
    expect(
      (["petrinaut", "hash"] as const).filter(
        (agent) => before[agent] !== after[agent],
      ),
    ).toEqual(readBy);
  },
);
