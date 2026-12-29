import { expect, test } from "vitest";

import {
  guidanceManifest,
  hashAgentGuidance,
  petrinautAgentGuidance,
  verifyGuidanceResume,
} from "./guidance-manifest.ts";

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
